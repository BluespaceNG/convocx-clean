import type { Pool, PoolClient } from 'pg';
import { logger } from '../config/logger';
import { evaluateAutomation } from './automation';
import { notifyNewInboundMessage } from './push';
import { maybeAutoReply } from './autoReply';
import {
  refreshGmailAccessToken,
  listGmailMessages,
  getGmailMessage,
  parseGmailMessage,
  sendGmailMessage,
  type GmailParsedMessage,
} from './gmail';
import { decryptCredentials } from '../utils/crypto';
import { formatSenderAddress, resolveConversationSenderName } from './senderIdentity';
import type { Db } from './conversations';

// Email channel ingest — streams owned-Gmail-OAuth mail into the unified inbox
// (PRD FR-3.2.5, FR-2.1). For each connected email channel we:
//   1. decrypt the stored refresh token,
//   2. refresh the short-lived access token,
//   3. list unread/new messages (optionally since a cursor),
//   4. upsert the conversation (keyed by threadId) + message rows (keyed by
//      Gmail message id) inside the channel's workspace,
//   5. reply outbound messages go back out through Gmail (FR-2.4).
//
// Upserts are idempotent: the same message/thread can be polled repeatedly
// without duplicating rows. This poller is the direct channel path for
// native inbox delivery.
//
// RLS note: channels/conversations/messages carry workspace-scoped RLS
// (CON-834/838). The poller therefore runs each channel's upserts on a
// dedicated connection with the session GUCs set to the channel's workspace +
// an active member of that workspace (the channel's creator when available),
// so the writes are visible to the tenant and never leak across workspaces.

export interface EmailChannelRow {
  id: string;
  name: string;
  credentials: Record<string, unknown>;
  account_id: string;
  workspace_id: string | null;
  created_by: string | null;
  platform_metadata?: Record<string, unknown>;
}

interface ConversationRow {
  id: string;
}

interface MessageRow {
  id: string;
}

export type EmailPublishFn = (channel: string, message: string) => Promise<unknown>;
export interface EmailInboundEvent {
  accountId: string;
  workspaceId: string | null;
  channelId: string;
  conversationId: string;
  fromEmail?: string;
  subject?: string;
  body?: string;
  messageId?: string;
  autoSubmitted?: string;
  precedence?: string;
  autoResponseSuppress?: string;
  listId?: string;
}

export interface EmailPollOptions {
  since?: string;
  maxResults?: number;
  publish?: EmailPublishFn;
  /** Called after a new inbound message is stored (best-effort). */
  onInbound?: (event: EmailInboundEvent) => void | Promise<void>;
}

const MAX_POLL_MESSAGES = 50;

export async function listEmailChannels(pg: Db): Promise<EmailChannelRow[]> {
  const result = await pg.query<EmailChannelRow>(
    // NOTE: channels has no created_by column (the interface allowed for it,
    // found 2026-12-08 when every poll failed with 'column created_by does
    // not exist'). platform_metadata carries the IMAP poll cursor.
    `SELECT id, name, credentials, account_id, workspace_id, platform_metadata
     FROM channels
     WHERE platform = 'email' AND is_active = true
       -- Borrowed rows carry no local credentials (they live in Mixpost);
       -- polling them only produces refresh-token noise every 60s.
       AND COALESCE((platform_metadata->>'borrowed')::boolean, false) = false
       -- Channels marked unauthorized (bad IMAP password / no Gmail token)
       -- stay out of the poll loop until a reconnect flips them back.
       AND COALESCE(connection_status, 'connected') <> 'unauthorized'
     ORDER BY created_at ASC`,
  );
  return result.rows;
}

async function resolveSessionUser(pg: Pool | PoolClient, channel: EmailChannelRow): Promise<string | null> {
  // Prefer the channel creator, else any active member of the workspace.
  if (channel.workspace_id) {
    if (channel.created_by) {
      const member = await pg.query<{ id: string }>(
        `SELECT wm.user_id AS id FROM workspace_members wm
         WHERE wm.workspace_id = $1 AND wm.user_id = $2 AND wm.status = 'active'
         LIMIT 1`,
        [channel.workspace_id, channel.created_by],
      );
      if (member.rows[0]) return member.rows[0].id;
    }
    const member = await pg.query<{ id: string }>(
      `SELECT wm.user_id AS id FROM workspace_members wm
       WHERE wm.workspace_id = $1 AND wm.status = 'active'
       ORDER BY wm.joined_at ASC NULLS LAST
       LIMIT 1`,
      [channel.workspace_id],
    );
    if (member.rows[0]) return member.rows[0].id;
  }
  return null;
}

export async function withChannelSession<T>(
  pool: Pool,
  channel: EmailChannelRow,
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('SELECT set_config($1, $2, false)', ['app.workspace_id', channel.workspace_id]);
    const userId = await resolveSessionUser(client, channel);
    await client.query('SELECT set_config($1, $2, false)', ['app.user_id', userId]);
    return await fn(client);
  } finally {
    await client.query("SELECT set_config('app.workspace_id', NULL, false)").catch(() => {});
    await client.query("SELECT set_config('app.user_id', NULL, false)").catch(() => {});
    client.release();
  }
}

export async function refreshTokenForChannel(channel: EmailChannelRow): Promise<string> {
  const creds = decryptCredentials(channel.credentials) as Record<string, string>;
  if (!creds.refreshToken) {
    throw new Error(`Email channel ${channel.id} has no Gmail refresh token`);
  }
  const tokens = await refreshGmailAccessToken(creds.refreshToken);
  return tokens.access_token;
}

export async function getGmailCredentials(
  channel: EmailChannelRow,
): Promise<{ accessToken: string; email: string }> {
  const accessToken = await refreshTokenForChannel(channel);
  const creds = decryptCredentials(channel.credentials) as Record<string, string>;
  return { accessToken, email: creds.email || '' };
}

export async function findOrCreateConversationForEmail(
  pg: Db,
  channel: EmailChannelRow,
  parsed: GmailParsedMessage,
): Promise<ConversationRow> {
  const existing = await pg.query<ConversationRow>(
    `SELECT id FROM conversations
     WHERE channel_id = $1 AND external_id = $2
     LIMIT 1`,
    [channel.id, parsed.threadId],
  );
  if (existing.rows[0]) return existing.rows[0];

  const subject = parsed.subject || '(no subject)';
  const participantName = parsed.fromName || parsed.fromEmail || 'Unknown';
  const result = await pg.query<ConversationRow>(
    `INSERT INTO conversations (
       channel_id, external_id, subject, status, priority,
       participant_data, last_message_at, account_id, workspace_id
     ) VALUES ($1, $2, $3, 'open', 'normal', $4, NOW(), $5, $6)
     RETURNING id`,
    [
      channel.id,
      parsed.threadId,
      subject.slice(0, 500),
      JSON.stringify({
        name: participantName,
        email: parsed.fromEmail,
        thumbnail: null,
      }),
      channel.account_id,
      channel.workspace_id,
    ],
  );
  return result.rows[0];
}

export async function upsertEmailMessage(
  pg: Db,
  conversationId: string,
  channel: EmailChannelRow,
  parsed: GmailParsedMessage,
  opts: { publish?: EmailPublishFn; onInbound?: EmailPollOptions['onInbound'] } = {},
): Promise<MessageRow> {
  const existing = await pg.query<MessageRow>(
    `SELECT id FROM messages
     WHERE conversation_id = $1 AND external_id = $2
     LIMIT 1`,
    [conversationId, parsed.id],
  );
  if (existing.rows[0]) return existing.rows[0];

  const senderData = {
    name: parsed.fromName || parsed.fromEmail || 'Unknown',
    email: parsed.fromEmail,
    type: 'user',
    thumbnail: null,
  };
  const metadata = {
    messageId: parsed.messageId,
    inReplyTo: parsed.inReplyTo,
    references: parsed.references,
    threadId: parsed.threadId,
    date: parsed.date,
    attachments: parsed.attachments,
    autoSubmitted: parsed.autoSubmitted,
    precedence: parsed.precedence,
    autoResponseSuppress: parsed.autoResponseSuppress,
    listId: parsed.listId,
  };

  const result = await pg.query<MessageRow>(
    `INSERT INTO messages (
       conversation_id, external_id, direction, body, html_body,
       metadata, sender_data, workspace_id, created_at, delivered_at
     ) VALUES ($1, $2, 'inbound', $3, $4, $5, $6, $7, NOW(), NOW())
     RETURNING id`,
    [
      conversationId,
      parsed.id,
      parsed.textBody,
      parsed.htmlBody,
      JSON.stringify(metadata),
      JSON.stringify(senderData),
      channel.workspace_id,
    ],
  );

  await pg.query(
    `UPDATE conversations
     SET last_message_at = NOW(), updated_at = NOW()
     WHERE id = $1`,
    [conversationId],
  );

  void evaluateAutomation(pg as unknown as import('pg').Pool, {
    conversationId, accountId: channel.account_id, workspaceId: channel.workspace_id,
    channelId: channel.id, body: parsed.textBody ?? '',
  }).catch(() => undefined);
  void notifyNewInboundMessage(pg as unknown as import('pg').Pool, { conversationId, accountId: channel.account_id, workspaceId: channel.workspace_id, senderName: senderData.name ?? 'New email', snippet: parsed.textBody ?? '' }).catch(() => undefined);
  void maybeAutoReply(pg as unknown as import('pg').Pool, undefined, { conversationId, accountId: channel.account_id, workspaceId: channel.workspace_id, channelId: channel.id }).catch(() => undefined);

  if (opts.publish) {
    try {
      const nowIso = new Date().toISOString();
      const message = {
        id: result.rows[0].id,
        conversation_id: conversationId,
        external_id: parsed.id,
        direction: 'inbound',
        body: parsed.textBody ?? '',
        html_body: parsed.htmlBody ?? null,
        metadata,
        sender_data: senderData,
        delivered_at: nowIso,
        created_at: nowIso,
        is_private: false,
      };
      const convoEvent = JSON.stringify({
        type: 'conversation_updated',
        conversation: {
          id: conversationId,
          last_message_preview: String(parsed.textBody ?? '').slice(0, 120),
          last_message_at: nowIso,
          last_message_direction: 'inbound',
        },
      });
      await Promise.all([
        opts.publish(`conversation:${conversationId}:messages`, JSON.stringify({ type: 'new_message', message })),
        opts.publish(`conversation:${conversationId}:updates`, convoEvent),
        opts.publish(`account:${channel.account_id}:updates`, convoEvent),
      ].map((p) => Promise.resolve(p).catch(() => undefined)));
    } catch { /* live event is best-effort */ }
  }

  if (opts.onInbound) {
    try {
      const out = opts.onInbound({
        accountId: channel.account_id,
        workspaceId: channel.workspace_id,
        channelId: channel.id,
        conversationId,
        fromEmail: parsed.fromEmail,
        subject: parsed.subject,
        body: parsed.textBody,
        messageId: parsed.messageId,
        autoSubmitted: parsed.autoSubmitted,
        precedence: parsed.precedence,
        autoResponseSuppress: parsed.autoResponseSuppress,
        listId: parsed.listId,
      });
      if (out && typeof (out as Promise<void>).then === 'function') {
        await (out as Promise<void>).catch((err) => logger.warn({ err, conversationId }, 'Inbound email callback failed'));
      }
    } catch (err) {
      logger.warn({ err, conversationId }, 'Inbound email callback failed');
    }
  }

  // Fire-and-forget webhook (message.received) — needs a Pool, the caller may
  // pass a client; only dispatch when we can resolve the app pool.
  return result.rows[0];
}

export interface EmailPollResult {
  channelId: string;
  newConversations: number;
  newMessages: number;
  error?: string;
}

/**
 * Poll all active email channels for a single workspace/account via a request-
 * scoped client (the caller has already set the RLS session GUCs). Used by the
 * per-workspace manual sync endpoint.
 */
export async function pollWorkspaceEmailChannels(
  pg: Db,
  opts: EmailPollOptions = {},
): Promise<EmailPollResult[]> {
  const channels = await listEmailChannels(pg);
  const results: EmailPollResult[] = [];
  for (const channel of channels) {
    try {
      results.push(await pollEmailChannelAny(pg, channel, opts));
    } catch (err: any) {
      logger.error({ err, channelId: channel.id }, 'Email channel poll failed');
      // Surface auth failures on the channel card (and stop polling it via
      // the unauthorized filter) instead of silent 60s error spam.
      if (err?.authenticationFailed || err?.serverResponseCode === 'AUTHENTICATIONFAILED' || /no Gmail refresh token|invalid_grant/i.test(String(err?.message ?? ''))) {
        await pg.query(
          `UPDATE channels SET connection_status = 'unauthorized',
           connection_error = $2, updated_at = NOW() WHERE id = $1`,
          [channel.id, 'Email authentication failed — reconnect this channel.'],
        ).catch(() => undefined);
      }
      results.push({ channelId: channel.id, newConversations: 0, newMessages: 0, error: err.message });
    }
  }
  return results;
}

/** Poll one email channel — Gmail (OAuth) or custom IMAP, by credential shape. */
export async function pollEmailChannelAny(
  pg: Db,
  channel: EmailChannelRow,
  opts: EmailPollOptions = {},
): Promise<EmailPollResult> {
  if (isImapChannelShape(channel.credentials)) {
    const { pollImapChannel } = await import('./imapIngest');
    return pollImapChannel(pg, channel, opts);
  }
  // Gmail-shaped channel without a refresh token (never OAuth-connected):
  // mark it unauthorized ONCE (surfaces on the Channels card) instead of
  // throwing every 60s poll cycle.
  try {
    const creds = decryptCredentials(channel.credentials) as Record<string, string>;
    if (!creds.refreshToken) {
      await pg.query(
        `UPDATE channels SET connection_status = 'unauthorized',
         connection_error = $2, is_active = false, updated_at = NOW() WHERE id = $1`,
        [channel.id, 'Gmail is not connected — reconnect this channel via OAuth.'],
      );
      return { channelId: channel.id, newConversations: 0, newMessages: 0, error: 'Gmail not connected (no refresh token) — channel marked unauthorized' };
    }
  } catch {
    // decrypt/shape failures fall through to the Gmail poller, which throws honestly
  }
  return pollEmailChannel(pg, channel, opts);
}

function isImapChannelShape(credentials: Record<string, unknown>): boolean {
  // Credentials are stored encrypted ({_enc}) — the shape check must look at
  // the DECRYPTED keys, otherwise every IMAP channel silently routes to the
  // Gmail path and fails with 'no Gmail refresh token' (found 2026-12-08).
  let creds: Record<string, unknown>;
  try {
    creds = decryptCredentials(credentials);
  } catch {
    return false;
  }
  const keys = Object.keys(creds ?? {});
  return keys.includes('imapPassword') && !keys.includes('refreshToken');
}

/**
 * Poll a single email channel for new messages and stream them into the inbox.
 * `since` (RFC 2822-ish timestamp) narrows the Gmail query to new mail only.
 */
export async function pollEmailChannel(
  pg: Db,
  channel: EmailChannelRow,
  opts: EmailPollOptions = {},
): Promise<EmailPollResult> {
  const { accessToken } = await getGmailCredentials(channel);

  const queryParts = ['in:inbox'];
  if (opts.since) queryParts.push(`after:${opts.since}`);
  const list = await listGmailMessages(accessToken, {
    query: queryParts.join(' '),
    maxResults: opts.maxResults ?? MAX_POLL_MESSAGES,
  });

  const ids = (list.messages ?? []).map((m) => m.id);
  let newConversations = 0;
  let newMessages = 0;

  for (const id of ids) {
    try {
      const full = await getGmailMessage(accessToken, id, 'full');
      const parsed = parseGmailMessage(full);
      const convo = await findOrCreateConversationForEmail(pg, channel, parsed);
      const existingConvo = await pg.query<{ count: string }>(
        'SELECT COUNT(*)::int AS count FROM messages WHERE conversation_id = $1',
        [convo.id],
      );
      const priorCount = parseInt(existingConvo.rows[0]?.count ?? '0', 10);
      await upsertEmailMessage(pg, convo.id, channel, parsed, { publish: opts.publish, onInbound: opts.onInbound });
      const newCount = parseInt(
        (await pg.query<{ count: string }>('SELECT COUNT(*)::int AS count FROM messages WHERE conversation_id = $1', [convo.id])).rows[0]?.count ?? '0',
        10,
      );
      if (newCount > priorCount) {
        newMessages += newCount - priorCount;
        if (priorCount === 0) newConversations += 1;
      }
    } catch (err: any) {
      logger.warn({ err, channelId: channel.id, messageId: id }, 'Failed to ingest Gmail message');
    }
  }

  return { channelId: channel.id, newConversations, newMessages };
}

/**
 * Poll all active email channels across all workspaces. Returns per-channel
 * results. Used by the periodic poller and the manual sync endpoint. Each
 * channel's writes run on a dedicated connection with the workspace/member
 * session GUCs so RLS stays intact for background ingestion.
 */
export async function pollAllEmailChannels(
  pool: Pool,
  opts: EmailPollOptions = {},
): Promise<EmailPollResult[]> {
  const channels = await listEmailChannels(pool);
  const results: EmailPollResult[] = [];
  for (const channel of channels) {
    try {
      if (isImapChannelShape(channel.credentials)) {
        // IMAP channels poll with their own connection; wrap in the RLS session
        // the same way so upserts stay workspace-scoped.
        const result = await withChannelSession(pool, channel, (client) =>
          (async () => {
            const { pollImapChannel } = await import('./imapIngest');
            return pollImapChannel(client, channel, { maxResults: 25, publish: opts.publish, onInbound: opts.onInbound });
          })(),
        );
        results.push(result);
      } else {
        const result = await withChannelSession(pool, channel, (client) => pollEmailChannel(client, channel, opts));
        results.push(result);
      }
    } catch (err: any) {
      // Surface auth failures on the channel (Channels card shows the red
      // dot) instead of erroring every 60s with no visible state change.
      if (err?.authenticationFailed || err?.serverResponseCode === 'AUTHENTICATIONFAILED') {
        await pool
          .query(
            `UPDATE channels SET connection_status = 'unauthorized',
             connection_error = $2, updated_at = NOW() WHERE id = $1`,
            [channel.id, 'IMAP authentication failed — reconnect this channel.'],
          )
          .catch(() => undefined);
      }
      logger.error({ err, channelId: channel.id }, 'Email channel poll failed');
      results.push({ channelId: channel.id, newConversations: 0, newMessages: 0, error: err.message });
    }
  }
  return results;
}

export interface EmailReplyResult {
  gmailMessageId: string;
  gmailThreadId: string;
}

/**
 * Send a reply back through Gmail for an email conversation (FR-2.4). Returns
 * the Gmail-side message + thread ids so the caller can persist the outbound
 * message with the correct external_id.
 */
export interface EmailAttachment {
  filename: string;
  contentType: string;
  data: Buffer;
}

export async function sendEmailReply(
  pg: Db,
  channel: EmailChannelRow,
  conversation: { id: string; external_id: string | null; subject: string | null },
  opts: {
    to: string; body: string; htmlBody?: string; subject?: string; cc?: string[]; bcc?: string[];
    listUnsubscribe?: string; senderName?: string; automated?: boolean; attachments?: EmailAttachment[];
  },
): Promise<EmailReplyResult> {
  // Resolve the thread context (Message-ID / References) from the last inbound
  // message so the reply lands in the same thread on every transport.
  const lastMsg = await pg.query<{ metadata: Record<string, unknown> }>(
    `SELECT metadata FROM messages
     WHERE conversation_id = $1
     ORDER BY created_at DESC LIMIT 1`,
    [conversation.id],
  );
  const meta = (lastMsg.rows[0]?.metadata ?? {}) as Record<string, unknown>;
  let senderName = typeof opts.senderName === 'string' && opts.senderName.trim() ? opts.senderName.trim() : '';
  if (!senderName) {
    senderName = (await resolveConversationSenderName(pg, { accountId: channel.account_id, conversationId: conversation.id })) || '';
  }
  const messageId = typeof meta.messageId === 'string' ? meta.messageId : undefined;
  const references = typeof meta.references === 'string' ? meta.references : undefined;
  const subjectLine = opts.subject?.trim()
    || (conversation.subject
      ? (/^re\s*:/i.test(conversation.subject)
          ? conversation.subject.replace(/^(Re:\s*)+/i, 'Re: ')
          : `Re: ${conversation.subject}`)
      : 'Re: (no subject)');

  // Custom IMAP/SMTP channels have no Gmail refresh token — their first
  // messages already go out via sendImapEmail (conversationsCreate); thread
  // replies must take the same path instead of 500ing in getGmailCredentials.
  const creds = decryptCredentials(channel.credentials) as Record<string, string>;
  if (!creds.refreshToken) {
    const { sendImapEmail } = await import('./imapIngest');
    const sent = await sendImapEmail(channel, {
      to: opts.to,
      subject: subjectLine,
      body: opts.body,
      inReplyTo: messageId,
      references,
      cc: opts.cc,
      bcc: opts.bcc,
      listUnsubscribe: opts.listUnsubscribe,
      fromName: senderName || undefined,
      automated: opts.automated,
      attachments: opts.attachments?.map((a) => ({
        filename: a.filename,
        contentType: a.contentType,
        content: a.data,
      })),
    });
    return { gmailMessageId: sent.messageId, gmailThreadId: conversation.external_id ?? sent.messageId };
  }

  const { accessToken, email } = await getGmailCredentials(channel);
  const result = await sendGmailMessage(accessToken, {
    to: opts.to,
    subject: subjectLine,
    textBody: opts.body,
    htmlBody: opts.htmlBody,
    threadId: conversation.external_id ?? undefined,
    inReplyTo: messageId,
    references,
    from: formatSenderAddress(senderName, email),
    cc: opts.cc,
    bcc: opts.bcc,
    listUnsubscribe: opts.listUnsubscribe,
    automated: opts.automated,
    attachments: opts.attachments?.map((a) => ({
      filename: a.filename,
      mimeType: a.contentType,
      data: a.data,
    })),
  });

  return { gmailMessageId: result.id, gmailThreadId: result.threadId };
}

/**
 * Send a standalone (new-thread) email from a workspace mailbox, e.g. a
 * booking confirmation with an .ics invite. Uses the same shared-mailbox
 * credentials as replies and keeps the agent display name on the From header.
 */
export async function sendTransactionalEmail(
  channel: EmailChannelRow,
  opts: {
    to: string; subject: string; body: string; senderName?: string;
    attachments?: EmailAttachment[]; listUnsubscribe?: string;
    cc?: string[]; bcc?: string[];
  },
): Promise<{ messageId: string }> {
  const creds = decryptCredentials(channel.credentials) as Record<string, string>;
  if (!creds.refreshToken) {
    const { sendImapEmail } = await import('./imapIngest');
    const sent = await sendImapEmail(channel, {
      to: opts.to,
      subject: opts.subject,
      body: opts.body,
      cc: opts.cc,
      bcc: opts.bcc,
      listUnsubscribe: opts.listUnsubscribe,
      fromName: opts.senderName?.trim() || undefined,
      attachments: opts.attachments?.map((a) => ({
        filename: a.filename,
        contentType: a.contentType,
        content: a.data,
      })),
    });
    return { messageId: sent.messageId };
  }
  const { accessToken, email } = await getGmailCredentials(channel);
  const result = await sendGmailMessage(accessToken, {
    to: opts.to,
    subject: opts.subject,
    textBody: opts.body,
    from: formatSenderAddress(opts.senderName ?? '', email),
    cc: opts.cc,
    bcc: opts.bcc,
    listUnsubscribe: opts.listUnsubscribe,
    attachments: opts.attachments?.map((a) => ({
      filename: a.filename,
      mimeType: a.contentType,
      data: a.data,
    })),
  });
  return { messageId: result.id };
}