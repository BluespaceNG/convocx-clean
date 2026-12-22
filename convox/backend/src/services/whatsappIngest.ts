import type { Pool, PoolClient } from 'pg';
import { logger } from '../config/logger';
import { decryptCredentials } from '../utils/crypto';
import {
  sendWhatsAppMessage,
  uploadWhatsAppMedia,
  sendWhatsAppMedia,
  evaluate24hWindow,
  type WhatsAppWebhookMessage,
} from './whatsapp';
import type { Db } from './conversations';

// WhatsApp channel ingest (PRD v6.1 FR-3.2.3, FR-2.1). Inbound messages arrive
// via the Meta Cloud API webhook (object=whatsapp, routes/webhooks.ts) and are
// streamed into the unified inbox the same way email ingest works: upsert the
// conversation (keyed by the customer's WhatsApp id within the channel) and the
// message rows (keyed by Meta message id). Outbound replies go back out through
// the Cloud API, honoring the 24h customer service window — free-form text only
// inside the window, template sends always allowed.
//
// RLS note: channels/conversations/messages carry workspace-scoped RLS
// (CON-834/838). Background ingestion therefore runs each channel's upserts on
// a dedicated connection with the session GUCs set to the channel's workspace +
// an active member of that workspace (the channel's creator when available).

interface WhatsAppChannelRow {
  id: string;
  name: string;
  credentials: Record<string, unknown>;
  account_id: string;
  workspace_id: string | null;
  created_by: string | null;
}

interface ConversationRow {
  id: string;
}

interface MessageRow {
  id: string;
}

export async function listWhatsAppChannels(pg: Db): Promise<WhatsAppChannelRow[]> {
  const result = await pg.query<WhatsAppChannelRow>(
    `SELECT id, name, credentials, account_id, workspace_id, NULL::uuid AS created_by
     FROM channels
     WHERE platform = 'whatsapp' AND is_active = true
     ORDER BY created_at ASC`,
  );
  return result.rows;
}

export function getWhatsAppCredentials(channel: WhatsAppChannelRow): {
  accessToken: string;
  phoneNumberId: string;
  businessAccountId: string;
  phoneNumber: string;
} {
  const creds = decryptCredentials(channel.credentials) as Record<string, string>;
  if (!creds.accessToken || !creds.phoneNumberId) {
    throw new Error(`WhatsApp channel ${channel.id} is missing accessToken/phoneNumberId credentials`);
  }
  return {
    accessToken: creds.accessToken,
    phoneNumberId: creds.phoneNumberId,
    businessAccountId: creds.businessAccountId || '',
    phoneNumber: creds.phoneNumber || creds.displayPhoneNumber || '',
  };
}

async function resolveSessionUser(pg: Pool | PoolClient, channel: WhatsAppChannelRow): Promise<string | null> {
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

async function withChannelSession<T>(
  pool: Pool,
  channel: WhatsAppChannelRow,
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

export interface WhatsAppInboundMessage {
  phoneNumberId: string;
  displayPhoneNumber: string;
  contactName?: string;
  from: string;
  message: WhatsAppWebhookMessage;
}

export async function findOrCreateConversationForWhatsApp(
  pg: Db,
  channel: WhatsAppChannelRow,
  inbound: WhatsAppInboundMessage,
): Promise<ConversationRow> {
  const externalId = inbound.from;
  const existing = await pg.query<ConversationRow>(
    `SELECT id FROM conversations
     WHERE channel_id = $1 AND external_id = $2
     LIMIT 1`,
    [channel.id, externalId],
  );
  if (existing.rows[0]) return existing.rows[0];

  const contactName = inbound.contactName || inbound.from;
  const result = await pg.query<ConversationRow>(
    `INSERT INTO conversations (
       channel_id, external_id, subject, status, priority,
       participant_data, last_message_at, account_id, workspace_id
     ) VALUES ($1, $2, $3, 'open', 'normal', $4, NOW(), $5, $6)
     RETURNING id`,
    [
      channel.id,
      externalId,
      `WhatsApp — ${contactName}`.slice(0, 500),
      JSON.stringify({
        name: contactName,
        phone: inbound.from,
        whatsapp: true,
      }),
      channel.account_id,
      channel.workspace_id,
    ],
  );
  return result.rows[0];
}

function messageBodyText(inbound: WhatsAppInboundMessage): string {
  const m = inbound.message;
  if (m.type === 'text') return m.textBody || '';
  if (m.type === 'location') return '📍 Location';
  if (m.type === 'contacts') return '👤 Contact';
  if (m.caption) return m.caption;
  const label = m.type.charAt(0).toUpperCase() + m.type.slice(1);
  return m.media?.mimeType ? `${label} (${m.media.mimeType})` : label;
}

export async function upsertWhatsAppMessage(
  pg: Db,
  conversationId: string,
  channel: WhatsAppChannelRow,
  inbound: WhatsAppInboundMessage,
): Promise<MessageRow> {
  const existing = await pg.query<MessageRow>(
    `SELECT id FROM messages
     WHERE conversation_id = $1 AND external_id = $2
     LIMIT 1`,
    [conversationId, inbound.message.id],
  );
  if (existing.rows[0]) return existing.rows[0];

  const m = inbound.message;
  const senderData = {
    name: inbound.contactName || inbound.from,
    phone: inbound.from,
    type: 'user',
    thumbnail: null,
  };
  const metadata: Record<string, unknown> = {
    whatsapp: {
      from: inbound.from,
      type: m.type,
      timestamp: m.timestamp,
      phoneNumberId: inbound.phoneNumberId,
      displayPhoneNumber: inbound.displayPhoneNumber,
    },
    media: m.media ?? undefined,
    errors: m.errors ?? undefined,
  };
  if (m.type !== 'text') metadata.attachments = m.media ? [m.media] : undefined;

  const createdAt = m.timestamp
    ? `to_timestamp(${parseInt(m.timestamp, 10) || Math.floor(Date.now() / 1000)})`
    : 'NOW()';

  const result = await pg.query<MessageRow>(
    `INSERT INTO messages (
       conversation_id, external_id, direction, body, html_body,
       metadata, sender_data, workspace_id, created_at, delivered_at
     ) VALUES ($1, $2, 'inbound', $3, NULL, $4, $5, $6, ${createdAt}, ${createdAt})
     RETURNING id`,
    [
      conversationId,
      m.id,
      messageBodyText(inbound),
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

  return result.rows[0];
}

export interface WhatsAppIngestResult {
  channelId: string;
  newConversations: number;
  newMessages: number;
  ignored: number;
  error?: string;
}

/**
 * Stream a batch of inbound WhatsApp webhook messages into the inbox. Each
 * message's conversation + message rows are idempotently upserted. Returns
 * per-channel counts so callers (webhook handler / manual sync) can report.
 */
export async function ingestWhatsAppMessages(
  pool: Pool,
  inboundMessages: WhatsAppInboundMessage[],
): Promise<WhatsAppIngestResult[]> {
  if (inboundMessages.length === 0) return [];

  const channels = await listWhatsAppChannels(pool);
  const byPhoneNumberId = new Map(channels.map((c) => {
    const creds = decryptCredentials(c.credentials) as Record<string, string>;
    return [creds.phoneNumberId, c];
  }));

  const grouped = new Map<string, WhatsAppInboundMessage[]>();
  for (const msg of inboundMessages) {
    const list = grouped.get(msg.phoneNumberId) ?? [];
    list.push(msg);
    grouped.set(msg.phoneNumberId, list);
  }

  const results: WhatsAppIngestResult[] = [];
  for (const [phoneNumberId, msgs] of grouped) {
    const channel = byPhoneNumberId.get(phoneNumberId);
    if (!channel) {
      results.push({ channelId: phoneNumberId, newConversations: 0, newMessages: 0, ignored: msgs.length });
      continue;
    }
    try {
      const result = await withChannelSession(pool, channel, async (client) => {
        let newConversations = 0;
        let newMessages = 0;
        for (const inbound of msgs) {
          const convo = await findOrCreateConversationForWhatsApp(client, channel, inbound);
          const existingConvo = await client.query<{ count: string }>(
            'SELECT COUNT(*)::int AS count FROM messages WHERE conversation_id = $1',
            [convo.id],
          );
          const priorCount = parseInt(existingConvo.rows[0]?.count ?? '0', 10);
          await upsertWhatsAppMessage(client, convo.id, channel, inbound);
          const newCount = parseInt(
            (await client.query<{ count: string }>('SELECT COUNT(*)::int AS count FROM messages WHERE conversation_id = $1', [convo.id])).rows[0]?.count ?? '0',
            10,
          );
          if (newCount > priorCount) {
            newMessages += newCount - priorCount;
            if (priorCount === 0) newConversations += 1;
            // Fire-and-forget webhook (message.received).
            void import('../routes/outgoingWebhooks').then(({ dispatchWebhook }) => {
              const appPool = (globalThis as { __convoxPgPool?: import('pg').Pool }).__convoxPgPool;
              if (appPool) {
                void dispatchWebhook(appPool, channel.account_id, channel.workspace_id, 'message.received', {
                  conversationId: convo.id, from: inbound.from, contactName: inbound.contactName,
                });
              }
            });
          }
        }
        return { newConversations, newMessages };
      });
      results.push({ channelId: channel.id, ...result, ignored: 0 });
    } catch (err: any) {
      logger.error({ err, channelId: channel.id }, 'WhatsApp message ingest failed');
      results.push({ channelId: channel.id, newConversations: 0, newMessages: 0, ignored: 0, error: err.message });
    }
  }
  return results;
}

export interface WhatsAppReplyResult {
  messageId?: string;
  error?: string;
  code?: number;
  errorSubcode?: number;
  within24h: boolean;
}

/**
 * Send a reply back through the WhatsApp Cloud API for a conversation (FR-2.4).
 * Enforces the 24h customer service window: free-form text is rejected (with a
 * typed error) when the customer's last inbound message is older than 24h, and
 * the caller should fall back to a template send. Template sends are always
 * allowed regardless of window state.
 */
export async function sendWhatsAppReply(
  pg: Db,
  channel: WhatsAppChannelRow,
  conversation: { id: string },
  opts: {
    to: string;
    body: string;
    template?: { name: string; language: string; components?: Array<Record<string, unknown>> };
    /** Quote/reply to a specific message id (Cloud API context). */
    contextMessageId?: string;
    /** WhatsApp media (attachments both ways): uploaded to /media, then sent. */
    attachments?: Array<{ buffer: Buffer; contentType: string; filename: string }>;
  },
): Promise<WhatsAppReplyResult> {
  const creds = getWhatsAppCredentials(channel);

  // Resolve the last inbound timestamp to evaluate the 24h window.
  const lastInbound = await pg.query<{ created_at: string | null }>(
    `SELECT MAX(created_at)::text AS created_at FROM messages
     WHERE conversation_id = $1 AND direction = 'inbound'`,
    [conversation.id],
  );
  const window = evaluate24hWindow(lastInbound.rows[0]?.created_at ?? null);

  if (!opts.template && !window.within24h) {
    return {
      error: 'The 24-hour customer service window has expired. Send an approved WhatsApp template instead of free-form text.',
      code: 131047,
      errorSubcode: 2490010,
      within24h: false,
    };
  }

  // Attachments (WhatsApp media): upload each file then send with caption.
  if (!opts.template && (opts.attachments?.length ?? 0) > 0) {
    let last: WhatsAppReplyResult = { within24h: window.within24h };
    for (const [i, file] of (opts.attachments ?? []).entries()) {
      const up = await uploadWhatsAppMedia(creds.phoneNumberId, creds.accessToken, file);
      if (up.error) return { ...last, error: up.error, within24h: window.within24h };
      const mediaType = file.contentType.startsWith('image/') ? 'image'
        : file.contentType.startsWith('audio/') ? 'audio'
        : file.contentType.startsWith('video/') ? 'video' : 'file';
      const sent = await sendWhatsAppMedia(creds.phoneNumberId, creds.accessToken, opts.to, {
        type: mediaType,
        mediaId: up.mediaId!,
        caption: i === 0 ? opts.body || undefined : undefined,
        ...(i === 0 && opts.contextMessageId ? { contextMessageId: opts.contextMessageId } : {}),
      });
      if (sent.error) return { ...last, error: sent.error, within24h: window.within24h };
      last = { messageId: sent.messageId, within24h: window.within24h };
    }
    return last;
  }

  const sendResult = await sendWhatsAppMessage(creds.phoneNumberId, creds.accessToken, opts.to, {
    text: opts.template ? undefined : opts.body,
    template: opts.template
      ? { name: opts.template.name, language: { code: opts.template.language }, components: opts.template.components }
      : undefined,
    ...(!opts.template && opts.contextMessageId ? { contextMessageId: opts.contextMessageId } : {}),
  });

  return { ...sendResult, within24h: window.within24h };
}