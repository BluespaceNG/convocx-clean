/**
 * IMAP/SMTP email ingest for custom (non-Gmail) email channels.
 *
 * The Gmail path lives in emailIngest.ts (via the Gmail REST API). Custom
 * channels store imapAddress/imapPort/imapLogin/imapPassword + SMTP fields
 * in channel credentials and are polled here:
 *
 * - pollImapChannel: connect, fetch unseen messages since the last stored
 *   UID, parse with mailparser, and upsert conversations/messages through
 *   the SAME shared helpers as Gmail (findOrCreateConversationForEmail /
 *   upsertEmailMessage) so threads unify in the inbox.
 * - sendImapEmail: reply/new message via nodemailer over the channel's SMTP.
 * - checkImapConnection: real authentication test for the health endpoint.
 */
import { ImapFlow } from 'imapflow';
import { simpleParser, ParsedMail } from 'mailparser';
import nodemailer from 'nodemailer';
import { logger } from '../config/logger';
import { decryptCredentials } from '../utils/crypto';
import type { Db } from './conversations';
import { findOrCreateConversationForEmail, upsertEmailMessage } from './emailIngest';
import type { EmailChannelRow, EmailPollResult } from './emailIngest';
import type { GmailParsedMessage } from './gmail';

export interface ImapCredentials {
  email: string;
  imapAddress: string;
  imapPort?: string;
  imapLogin?: string;
  imapPassword: string;
  smtpAddress?: string;
  smtpPort?: string;
  smtpLogin?: string;
  smtpPassword?: string;
}

export function isImapChannel(credentials: Record<string, unknown>): boolean {
  const keys = Object.keys(credentials);
  return keys.includes('imapPassword') && !keys.includes('refreshToken');
}

export function parseImapCredentials(channel: EmailChannelRow): ImapCredentials {
  const c = decryptCredentials(channel.credentials) as unknown as ImapCredentials;
  if (!c.imapAddress || !c.imapPassword) {
    throw new Error('Email channel is missing IMAP credentials');
  }
  return c;
}

function imapClient(creds: ImapCredentials): ImapFlow {
  const port = Number(creds.imapPort ?? 993);
  return new ImapFlow({
    host: creds.imapAddress,
    port,
    secure: port === 993,
    auth: { user: creds.imapLogin || creds.email, pass: creds.imapPassword },
    logger: false,
  });
}

/** Build the shared GmailParsedMessage shape the email ingest expects. */
async function toParsed(mail: ParsedMail, uidHint: number): Promise<GmailParsedMessage> {
  const fromAddress = mail.from?.value?.[0]?.address ?? '';
  const fromName = mail.from?.value?.[0]?.name ?? '';
  const header = (name: string): string | undefined => {
    const v = mail.headers.get(name);
    const text = Array.isArray(v) ? v.join(' ') : String(v ?? '');
    return text.trim() || undefined;
  };
  const references = String(mail.headers.get('references') ?? '').trim();
  const inReplyTo = String(mail.headers.get('in-reply-to') ?? '').trim();
  // Thread key: reply chains share the root Message-ID; otherwise derive a
  // stable key from sender + subject so follow-ups thread together.
  const rootMessageId = (references || inReplyTo).split(/\s+/)[0] ?? '';
  const threadKey = rootMessageId || `imap-${fromAddress}-${mail.subject ?? ''}`;
  const html = typeof mail.html === 'string' ? mail.html : Array.isArray(mail.html) ? mail.html.join('') : false;
  const attachments = (mail.attachments ?? []).map((a) => ({
    filename: a.filename ?? 'attachment',
    mimeType: a.contentType ?? 'application/octet-stream',
    size: a.size ?? 0,
    data: a.content ? Buffer.from(a.content).toString('base64') : undefined,
  }));
  return {
    id: String(mail.messageId ?? `${uidHint}-${mail.subject ?? ''}`),
    threadId: Buffer.from(threadKey).toString('base64url').slice(0, 120),
    fromName,
    fromEmail: fromAddress,
    toEmail: (mail.to && !Array.isArray(mail.to) ? mail.to.value?.[0]?.address : undefined) ?? '',
    subject: mail.subject ?? '(no subject)',
    date: mail.date ? mail.date.toISOString() : undefined,
    messageId: String(mail.messageId ?? ''),
    inReplyTo,
    references: references || undefined,
    autoSubmitted: header('auto-submitted'),
    precedence: header('precedence'),
    autoResponseSuppress: header('x-auto-response-suppress'),
    listId: header('list-id'),
    textBody: (mail.text ?? '').toString().trim(),
    htmlBody: html ? String(html) : undefined,
    attachments,
  };
}

export async function pollImapChannel(
  pg: Db,
  channel: EmailChannelRow,
  opts: { maxResults?: number; publish?: (channel: string, message: string) => Promise<unknown>; onInbound?: import('./emailIngest').EmailPollOptions['onInbound'] } = {},
): Promise<EmailPollResult> {
  const creds = parseImapCredentials(channel);
  const client = imapClient(creds);
  let newConversations = 0;
  let newMessages = 0;

  try {
    await client.connect();
    const lock = await client.getMailboxLock('INBOX');

    try {
      // Resume from the last processed UID stored in platform_metadata.
      // Re-scan a small window behind the cursor so a message that arrived
      // while the server was down or failed parsing is recovered (upserts are
      // idempotent by Message-ID).
      const lastUid = Number(
        (channel as unknown as { platform_metadata?: { imapLastUid?: number } }).platform_metadata?.imapLastUid ?? 0,
      );
      const windowStart = Math.max(1, lastUid - 10);
      const search = lastUid > 0 ? { uid: `${windowStart}:*` } : { seen: false };
      const found = await client.search(search, { uid: true });
      const uids = (Array.isArray(found) ? found : [])
        .map((uid) => Number(uid))
        .filter((uid) => Number.isFinite(uid) && uid > 0)
        .filter((uid) => lastUid === 0 || uid >= windowStart)
        .sort((a, b) => a - b)
        .slice(-1 * (opts.maxResults ?? 25));

      let maxProcessedUid = lastUid;
      for (const uid of uids) {
        const fetched = await client.fetchOne(
          String(uid),
          { uid: true, source: true, envelope: true },
          { uid: true },
        );
        const msg = typeof fetched === 'object' && fetched !== null ? fetched : null;
        if (!msg?.source) continue;
        try {
          const mail = await simpleParser(msg.source);
          const parsed = await toParsed(mail, uid);
          const convo = await findOrCreateConversationForEmail(pg, channel, parsed);
          const before = await pg.query<{ count: number }>(
            'SELECT COUNT(*)::int AS count FROM messages WHERE conversation_id = $1',
            [convo.id],
          );
          await upsertEmailMessage(pg, convo.id, channel, parsed, { publish: opts.publish, onInbound: opts.onInbound });
          const after = await pg.query<{ count: number }>(
            'SELECT COUNT(*)::int AS count FROM messages WHERE conversation_id = $1',
            [convo.id],
          );
          if (after.rows[0].count > before.rows[0].count) {
            newMessages += after.rows[0].count - before.rows[0].count;
            if (before.rows[0].count === 0) newConversations += 1;
          }
          if (uid > maxProcessedUid) maxProcessedUid = uid;
        } catch (err: unknown) {
          logger.warn({ err, channelId: channel.id, uid }, 'Failed to ingest IMAP message');
        }
      }

      // Persist the poll cursor only up to the last message that ingested
      // cleanly so a parse/database failure can never skip mail forever.
      if (maxProcessedUid > lastUid) {
        await pg.query(
          `UPDATE channels SET platform_metadata = platform_metadata || $2::jsonb WHERE id = $1`,
          [channel.id, JSON.stringify({ imapLastUid: maxProcessedUid })],
        );
      }
    } finally {
      lock.release();
    }
  } catch (err: unknown) {
    // Surface a message the operator can act on (e.g. wrong password).
    const message = friendlyImapError(err);
    logger.warn({ err, channelId: channel.id }, 'IMAP poll failed');
    // Auth failures are terminal until reconnect: mark the channel so the
    // Channels card shows it and the poll loop stops hammering every 60s.
    const e = err as { authenticationFailed?: boolean; serverResponseCode?: string };
    if (e?.authenticationFailed || e?.serverResponseCode === 'AUTHENTICATIONFAILED') {
      await pg.query(
        `UPDATE channels SET connection_status = 'unauthorized',
         connection_error = $2, updated_at = NOW() WHERE id = $1`,
        [channel.id, message],
      ).catch(() => undefined);
    }
    return { channelId: channel.id, newConversations: 0, newMessages: 0, error: message };
  } finally {
    try { client.close(); } catch { /* already closed */ }
  }

  return { channelId: channel.id, newConversations, newMessages };
}

/** Send an outbound email through the channel's SMTP server. */
export async function sendImapEmail(
  channel: EmailChannelRow,
  opts: {
    to: string; subject: string; body: string; inReplyTo?: string; references?: string;
    cc?: string[]; bcc?: string[]; listUnsubscribe?: string; fromName?: string; automated?: boolean;
    attachments?: Array<{ filename: string; contentType: string; content: Buffer }>;
  },
): Promise<{ messageId: string }> {
  const creds = parseImapCredentials(channel);
  const port = Number(creds.smtpPort ?? 587);
  const transporter = nodemailer.createTransport({
    host: creds.smtpAddress ?? creds.imapAddress,
    port,
    secure: port === 465,
    requireTLS: port !== 465,
    auth: { user: creds.smtpLogin || creds.imapLogin || creds.email, pass: creds.smtpPassword || creds.imapPassword },
  });
  const info = await transporter.sendMail({
    from: opts.fromName?.trim() ? { name: opts.fromName.trim().slice(0, 120), address: creds.email } : creds.email,
    to: opts.to,
    cc: opts.cc?.length ? opts.cc : undefined,
    bcc: opts.bcc?.length ? opts.bcc : undefined,
    subject: opts.subject,
    text: opts.body,
    inReplyTo: opts.inReplyTo,
    references: opts.references,
    headers: {
      ...(opts.listUnsubscribe ? { 'List-Unsubscribe': opts.listUnsubscribe } : {}),
      ...(opts.automated ? { 'Auto-Submitted': 'auto-replied', 'X-Auto-Response-Suppress': 'All' } : {}),
    },
    attachments: opts.attachments?.map((a) => ({
      filename: a.filename,
      contentType: a.contentType,
      content: a.content,
    })),
  });
  return { messageId: info.messageId ?? '' };
}

/** Real authentication test for the health endpoint — connects and logs in. */
export async function checkImapConnection(channel: EmailChannelRow): Promise<{ ok: boolean; error?: string }> {
  try {
    const creds = parseImapCredentials(channel);
    const client = imapClient(creds);
    await client.connect();
    await client.logout();
    return { ok: true };
  } catch (err: unknown) {
    return { ok: false, error: friendlyImapError(err) };
  }
}

/** imapflow surfaces provider rejections as bare 'Command failed' — translate
 *  the common cases into something the operator can act on. */
export function friendlyImapError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err ?? 'IMAP connection failed');
  if (/AUTHENTICATIONFAILED|authentication failed|Invalid credentials|LOGINDISABLED/i.test(msg)) {
    return 'IMAP authentication failed — check the IMAP username and password in the channel settings';
  }
  if (/ENOTFOUND|EAI_AGAIN|getaddrinfo/i.test(msg)) {
    return 'IMAP server hostname could not be resolved — check the IMAP server address';
  }
  if (/ECONNREFUSED|ETIMEDOUT|ECONNRESET/i.test(msg)) {
    return 'Could not reach the IMAP server — check the address and port';
  }
  return msg === 'Command failed' ? 'IMAP connection or authentication failed — verify the server, username and password' : msg;
}

