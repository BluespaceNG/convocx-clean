import type { Pool } from 'pg';
import type { RedisClientType } from 'redis';
import { logger } from '../config/logger';
import { config } from '../config';
import { verifyMetaWebhookSignature, metaGraphUrl } from './metaGraph';
import { decryptCredentials } from '../utils/crypto';

export interface MetaMessagingEvent {
  senderId: string;
  pageId: string;
  messageId: string;
  text: string;
  timestamp: number;
  object: 'page' | 'instagram';
}

interface MetaWebhookEntry {
  messaging?: Array<{
    sender?: { id?: string };
    recipient?: { id?: string };
    timestamp?: number;
    message?: { mid?: string; text?: string; is_echo?: boolean };
    postback?: { mid?: string; title?: string; payload?: string };
  }>;
}

/**
 * Parse a Meta webhook payload (object page|instagram) into inbound messaging
 * events. Echoes of our own sends are dropped so agent replies never loop
 * back as new inbound. Non-message entries (read receipts, reactions) pass
 * through silently.
 */
export function parseMetaWebhookEvents(payload: unknown): MetaMessagingEvent[] {
  if (!payload || typeof payload !== 'object') return [];
  const body = payload as { object?: string; entry?: MetaWebhookEntry[] };
  if (body.object !== 'page' && body.object !== 'instagram') return [];
  const object = body.object;
  const out: MetaMessagingEvent[] = [];
  for (const entry of body.entry ?? []) {
    for (const item of entry.messaging ?? []) {
      const senderId = item.sender?.id;
      const pageId = item.recipient?.id;
      if (!senderId || !pageId) continue;
      if (item.message?.is_echo) continue;
      if (item.message?.mid && typeof item.message.text === 'string') {
        out.push({
          senderId,
          pageId,
          messageId: item.message.mid,
          text: item.message.text,
          timestamp: item.timestamp ?? Date.now(),
          object,
        });
      } else if (item.postback && (item.postback.title || item.postback.payload)) {
        out.push({
          senderId,
          pageId,
          messageId: item.postback.mid ?? `postback-${item.timestamp ?? Date.now()}`,
          text: item.postback.title ?? item.postback.payload ?? '',
          timestamp: item.timestamp ?? Date.now(),
          object,
        });
      }
    }
  }
  return out;
}

interface MetaChannelRow {
  id: string;
  name: string;
  platform: string;
  account_id: string;
  workspace_id: string | null;
  credentials: Record<string, unknown>;
}

/** Find the native channel whose stored Page token matches the event's page. */
export async function findMetaChannel(
  pg: Pool,
  event: MetaMessagingEvent,
): Promise<MetaChannelRow | null> {
  const { rows } = await pg.query<MetaChannelRow>(
    `SELECT id, name, platform, account_id, workspace_id, credentials
     FROM channels
     WHERE is_active = true AND platform IN ('facebook', 'instagram')`,
  );
  for (const row of rows) {
    let creds: Record<string, unknown>;
    try {
      creds = decryptCredentials(row.credentials ?? {}) as Record<string, unknown>;
    } catch {
      continue;
    }
    const pageId = typeof creds.pageId === 'string' ? creds.pageId : null;
    const igId = typeof creds.instagramPageId === 'string' ? creds.instagramPageId : null;
    if (pageId === event.pageId || igId === event.pageId) return row;
  }
  return null;
}

export interface MetaIngestResult {
  conversationId: string;
  messageId: string;
  created: boolean;
}

/** Idempotent upsert of one inbound Meta event (mid = external_id). */
export async function ingestMetaEvent(
  pg: Pool,
  redis: RedisClientType | undefined,
  channel: MetaChannelRow,
  event: MetaMessagingEvent,
): Promise<MetaIngestResult> {
  const convoExternalId = `meta:${event.pageId}:${event.senderId}`;
  const existingConvo = await pg.query<{ id: string }>(
    'SELECT id FROM conversations WHERE channel_id = $1 AND external_id = $2 LIMIT 1',
    [channel.id, convoExternalId],
  );
  let conversationId = existingConvo.rows[0]?.id;
  let convoCreated = false;
  if (!conversationId) {
    const created = await pg.query<{ id: string }>(
      `INSERT INTO conversations (
         channel_id, external_id, subject, status, priority,
         participant_data, last_message_at, account_id, workspace_id
       ) VALUES ($1, $2, $3, 'open', 'normal', $4, to_timestamp($5), $6, $7)
       RETURNING id`,
      [
        channel.id,
        convoExternalId,
        `${channel.platform === 'instagram' ? 'Instagram' : 'Messenger'} — ${event.senderId}`.slice(0, 500),
        JSON.stringify({ name: event.senderId, providerId: event.senderId, source: event.object }),
        Math.floor(event.timestamp / 1000),
        channel.account_id,
        channel.workspace_id,
      ],
    );
    conversationId = created.rows[0].id;
    convoCreated = true;
  }

  const existingMsg = await pg.query<{ id: string }>(
    'SELECT id FROM messages WHERE conversation_id = $1 AND external_id = $2 LIMIT 1',
    [conversationId, event.messageId],
  );
  if (existingMsg.rows[0]) {
    return { conversationId, messageId: existingMsg.rows[0].id, created: false };
  }

  const createdAt = new Date(event.timestamp).toISOString();
  const inserted = await pg.query<{ id: string }>(
    `INSERT INTO messages (
       conversation_id, external_id, direction, body, html_body,
       metadata, sender_data, workspace_id, created_at, delivered_at
     ) VALUES ($1, $2, 'inbound', $3, NULL, $4, $5, $6, $7, $7)
     RETURNING id`,
    [
      conversationId,
      event.messageId,
      event.text,
      JSON.stringify({ meta: { object: event.object, pageId: event.pageId, senderId: event.senderId, mid: event.messageId } }),
      JSON.stringify({ name: event.senderId, type: 'contact' }),
      channel.workspace_id,
      createdAt,
    ],
  );
  const messageId = inserted.rows[0].id;

  await pg.query(
    'UPDATE conversations SET last_message_at = $2, updated_at = NOW() WHERE id = $1',
    [conversationId, createdAt],
  );

  if (redis) {
    const msgEvent = JSON.stringify({
      type: 'new_message',
      message: { id: messageId, conversation_id: conversationId, direction: 'inbound', body: event.text, sender_data: { name: event.senderId }, created_at: createdAt },
    });
    const convoEvent = JSON.stringify({
      type: 'conversation_updated',
      conversation: { id: conversationId, last_message_preview: event.text.slice(0, 120), last_message_at: createdAt },
    });
    await Promise.all([
      redis.publish(`conversation:${conversationId}:messages`, msgEvent),
      redis.publish(`conversation:${conversationId}:updates`, convoEvent),
      redis.publish(`account:${channel.account_id}:updates`, convoEvent),
    ].map((p) => Promise.resolve(p).catch((e) => logger.error({ err: e }, 'Meta webhook Redis publish failed'))));
  }
  return { conversationId, messageId, created: true };
}

/** Subscribe the Page to the app so messaging events flow (best-effort). */
export async function subscribePageToApp(pageId: string, pageAccessToken: string): Promise<boolean> {
  try {
    const url = metaGraphUrl(config.meta.apiVersion, `/${pageId}/subscribed_apps`, { access_token: pageAccessToken });
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ subscribed_fields: ['messages', 'messaging_postbacks'] }),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      logger.warn({ pageId, status: res.status, body: body.slice(0, 300) }, 'Page app subscription failed');
      return false;
    }
    logger.info({ pageId }, 'Page subscribed to app messaging events');
    return true;
  } catch (err) {
    logger.warn({ err, pageId }, 'Page app subscription request failed');
    return false;
  }
}

/** HMAC gate shared by the route (kept pure for tests). */
export function metaSignatureValid(rawBody: Buffer, signatureHeader: string | undefined): boolean {
  return verifyMetaWebhookSignature(rawBody, signatureHeader);
}
