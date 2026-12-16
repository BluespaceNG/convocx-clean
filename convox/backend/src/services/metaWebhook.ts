/**
 * Meta webhook service — full event surface (Chatwoot FB/IG channel parity):
 * messages (text + attachments + reply-to), emoji reactions, delivery/read
 * receipts, and postbacks. Echoes of our own sends are dropped so agent
 * replies never loop back as inbound.
 */
import type { Pool } from 'pg';
import type { RedisClientType } from 'redis';
import { logger } from '../config/logger';
import { evaluateAutomation } from './automation';
import { notifyNewInboundMessage } from './push';
import { maybeAutoReply } from './autoReply';
import { config } from '../config';
import { verifyMetaWebhookSignature, metaGraphUrl } from './metaGraph';
import { decryptCredentials } from '../utils/crypto';
import { storeAttachmentBestEffort, kindForContentType } from './objectStore';
import { instagramLoginApiVersion } from './instagramLogin';

export interface MetaMessagingEvent {
  kind: 'message';
  senderId: string;
  pageId: string;
  messageId: string;
  text: string;
  /** Inbound media from the customer (Meta CDN payload URLs). */
  attachments: Array<{ type: string; payloadUrl: string }>;
  /** Reply-to threading: the mid this message quotes. */
  replyToMid?: string;
  timestamp: number;
  object: 'page' | 'instagram';
}

export interface MetaReactionEvent {
  kind: 'reaction';
  senderId: string;
  pageId: string;
  /** The mid the reaction applies to. */
  mid: string;
  reaction: string;
  /** Messenger only: the reacting user's app-scoped id. */
  userId?: string;
  timestamp: number;
}

export interface MetaReceiptEvent {
  kind: 'receipt';
  pageId: string;
  receipt: 'delivered' | 'read';
  /** Messenger delivery carries explicit mids. */
  mids: string[];
  /** Messenger/IG read watermark (ms epoch) — everything sent before it. */
  watermark?: number;
  timestamp: number;
}

export type MetaIngestEvent = MetaMessagingEvent | MetaReactionEvent | MetaReceiptEvent;

interface MetaWebhookEntry {
  messaging?: Array<{
    sender?: { id?: string };
    recipient?: { id?: string };
    timestamp?: number;
    message?: {
      mid?: string;
      text?: string;
      is_echo?: boolean;
      attachments?: Array<{ type?: string; payload?: { url?: string } }>;
      reply_to?: { mid?: string; message_id?: string };
    };
    reaction?: { reaction?: string; emoji?: string; mid?: string; user_id?: string };
    delivery?: { mids?: string[]; watermark?: number };
    read?: { watermark?: number };
    postback?: { mid?: string; title?: string; payload?: string };
  }>;
}

/**
 * Parse a Meta webhook payload (object page|instagram) into the full event
 * surface. Unknown shapes are skipped silently.
 */
export function parseMetaWebhookEvents(payload: unknown): MetaIngestEvent[] {
  if (!payload || typeof payload !== 'object') return [];
  const body = payload as { object?: string; entry?: MetaWebhookEntry[] };
  if (body.object !== 'page' && body.object !== 'instagram') return [];
  const object = (body.object === 'instagram' ? 'instagram' : 'page') as 'page' | 'instagram';
  const out: MetaIngestEvent[] = [];
  for (const entry of body.entry ?? []) {
    for (const item of entry.messaging ?? []) {
      const senderId = item.sender?.id;
      const pageId = item.recipient?.id;
      if (!senderId || !pageId) continue;
      const ts = item.timestamp ?? Date.now();

      // Reactions arrive in two shapes: Instagram puts `reaction` at the
      // messaging-item top level; Messenger nests it under message.reaction
      // ({mid, action: 'react'|'remove', reaction: 'like'|…, emoji}).
      const reactionItem = item.reaction?.mid
        ? { mid: item.reaction.mid, emoji: item.reaction.emoji || item.reaction.reaction || '👍', userId: item.reaction.user_id, remove: false }
        : (item.message as { reaction?: { mid?: string; action?: string; emoji?: string; reaction?: string } } | undefined)?.reaction?.mid
          ? {
              mid: ((item.message as { reaction: { mid: string } }).reaction.mid),
              emoji: ((item.message as { reaction?: { emoji?: string; reaction?: string } }).reaction?.emoji
                || (item.message as { reaction?: { emoji?: string; reaction?: string } }).reaction?.reaction || '👍'),
              userId: undefined as string | undefined,
              remove: ((item.message as { reaction?: { action?: string } }).reaction?.action === 'remove'),
            }
          : null;
      if (reactionItem?.mid) {
        out.push({
          kind: 'reaction',
          senderId,
          pageId,
          mid: reactionItem.mid,
          reaction: reactionItem.remove ? '' : reactionItem.emoji,
          userId: reactionItem.userId,
          timestamp: ts,
        });
        continue;
      }

      if (item.delivery || item.read) {
        if (item.delivery) {
          out.push({
            kind: 'receipt',
            pageId,
            receipt: 'delivered',
            mids: item.delivery.mids ?? [],
            watermark: item.delivery.watermark,
            timestamp: ts,
          });
        }
        if (item.read) {
          out.push({
            kind: 'receipt',
            pageId,
            receipt: 'read',
            mids: [],
            watermark: item.read.watermark,
            timestamp: ts,
          });
        }
        continue;
      }

      if (item.message?.is_echo) continue;
      // Attachment-only messages have no text field — accept them too.
      const hasAttachments = (item.message?.attachments ?? []).some((a) => typeof a.payload?.url === 'string');
      if (item.message?.mid && (typeof item.message.text === 'string' || hasAttachments)) {
        out.push({
          kind: 'message',
          senderId,
          pageId,
          messageId: item.message.mid,
          text: item.message.text ?? '',
          attachments: (item.message.attachments ?? [])
            .filter((a) => typeof a.payload?.url === 'string')
            .map((a) => ({ type: a.type ?? 'file', payloadUrl: a.payload!.url! })),
          replyToMid: item.message.reply_to?.mid ?? item.message.reply_to?.message_id,
          timestamp: ts,
          object,
        });
      } else if (item.postback && (item.postback.title || item.postback.payload)) {
        out.push({
          kind: 'message',
          senderId,
          pageId,
          messageId: item.postback.mid ?? `postback-${item.timestamp ?? Date.now()}`,
          text: item.postback.title ?? item.postback.payload ?? '',
          attachments: [],
          timestamp: ts,
          object,
        });
      }
    }
  }
  return out;
}

export interface MetaChannelRow {
  id: string;
  name: string;
  platform: string;
  account_id: string;
  workspace_id: string | null;
  credentials: Record<string, unknown>;
}

export async function findMetaChannel(
  pg: Pool,
  pageId: string,
): Promise<MetaChannelRow | null> {
  const { rows } = await pg.query<MetaChannelRow>(
    `SELECT id, name, platform, account_id, workspace_id, credentials
     FROM channels
     WHERE is_active = true AND platform IN ('facebook', 'instagram')`,
  );
  // Prefer an exact pageId credential match (Messenger Page, or a
  // standalone Instagram Login channel whose pageId IS the IG professional
  // account id), then fall back to an Instagram account linked to a Page.
  let igFallback: MetaChannelRow | null = null;
  for (const row of rows) {
    let creds: Record<string, unknown>;
    try {
      creds = decryptCredentials(row.credentials ?? {}) as Record<string, unknown>;
    } catch {
      continue;
    }
    const credPageId = typeof creds.pageId === 'string' ? creds.pageId : null;
    const igId = typeof creds.instagramPageId === 'string' ? creds.instagramPageId : null;
    if (credPageId === pageId) return row;
    if (igId === pageId && !igFallback) igFallback = row;
  }
  return igFallback;
}

export interface MetaIngestResult {
  conversationId: string;
  messageId: string;
  created: boolean;
}

/** Idempotent upsert of one inbound Meta message (mid = external_id). */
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
  }

  const existingMsg = await pg.query<{ id: string }>(
    'SELECT id FROM messages WHERE conversation_id = $1 AND external_id = $2 LIMIT 1',
    [conversationId, event.messageId],
  );
  if (existingMsg.rows[0]) {
    return { conversationId, messageId: existingMsg.rows[0].id, created: false };
  }

  // Attachments: Meta payload URLs are CDN links (often need the page token
  // and expire) — download and persist in object storage so they render
  // forever. Fallback: keep the raw URL.
  const attachments: Array<{ fileType: string; dataUrl: string; name?: string }> = [];
  if (event.attachments.length > 0) {
    let pageToken: string | undefined;
    try {
      const decrypted = decryptCredentials(channel.credentials ?? {}) as Record<string, unknown>;
      pageToken = typeof decrypted.pageAccessToken === 'string' ? decrypted.pageAccessToken : undefined;
    } catch {
      pageToken = undefined;
    }
    for (let i = 0; i < event.attachments.length; i++) {
      const a = event.attachments[i];
      try {
        const res = await fetch(a.payloadUrl, {
          headers: pageToken ? { Authorization: `Bearer ${pageToken}` } : {},
        });
        if (!res.ok) throw new Error(`Meta CDN fetch ${res.status}`);
        const buf = Buffer.from(await res.arrayBuffer());
        const contentType = res.headers.get('Content-Type') ?? guessContentType(a.type);
        const ext = a.type === 'image' ? 'png' : a.type === 'audio' ? 'oga' : a.type === 'video' ? 'mp4' : 'bin';
        const stored = await storeAttachmentBestEffort(
          `meta/${event.pageId}/${event.messageId}-${i}.${ext}`,
          buf,
          contentType,
          a.payloadUrl,
        );
        attachments.push({ fileType: kindForContentType(contentType), dataUrl: stored.dataUrl, name: a.type });
      } catch (err) {
        logger.warn({ err, mid: event.messageId }, 'Meta inbound attachment download failed — keeping URL');
        attachments.push({ fileType: kindForContentType(guessContentType(a.type)), dataUrl: a.payloadUrl, name: a.type });
      }
    }
  }

  // Reply-to: resolve the quoted message's body snippet for the preview.
  let replyTo: { mid: string; snippet: string | null } | null = null;
  if (event.replyToMid) {
    const quoted = await pg.query<{ body: string }>(
      'SELECT body FROM messages WHERE conversation_id = $1 AND external_id = $2 LIMIT 1',
      [conversationId, event.replyToMid],
    );
    replyTo = { mid: event.replyToMid, snippet: quoted.rows[0]?.body?.slice(0, 120) ?? null };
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
      JSON.stringify({
        meta: {
          object: event.object,
          pageId: event.pageId,
          senderId: event.senderId,
          mid: event.messageId,
          ...(replyTo ? { replyTo } : {}),
        },
        ...(attachments.length ? { attachments } : {}),
      }),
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
      message: {
        id: messageId,
        conversation_id: conversationId,
        direction: 'inbound',
        body: event.text,
        sender_data: { name: event.senderId },
        metadata: { ...(replyTo ? { meta: { replyTo } } : {}), ...(attachments.length ? { attachments } : {}) },
        created_at: createdAt,
      },
    });
    const convoEvent = JSON.stringify({
      type: 'conversation_updated',
      conversation: { id: conversationId, last_message_preview: event.text.slice(0, 120), last_message_at: createdAt },
    });
    await Promise.all([
      redis.publish(`conversation:${conversationId}:messages`, msgEvent),
      redis.publish(`conversation:${conversationId}:updates`, convoEvent),
      redis.publish(`account:${channel.account_id}:updates`, convoEvent),
      // Account-channel new_message: clients that never subscribed to the
      // conversation channel (open thread) still append the message live.
      redis.publish(`account:${channel.account_id}:updates`, msgEvent),
    ].map((p) => Promise.resolve(p).catch((e) => logger.error({ err: e }, 'Meta webhook Redis publish failed'))));
  }

  void evaluateAutomation(pg, {
    conversationId, accountId: channel.account_id, workspaceId: channel.workspace_id,
    channelId: channel.id, body: event.text,
  }).catch(() => undefined);
  void notifyNewInboundMessage(pg, { conversationId, accountId: channel.account_id, workspaceId: channel.workspace_id, senderName: event.senderId, snippet: event.text }).catch(() => undefined);
  void maybeAutoReply(pg, undefined, { conversationId, accountId: channel.account_id, workspaceId: channel.workspace_id, channelId: channel.id }).catch(() => undefined);

  // Facebook only: fetch the human name for the PSID (Chatwoot parity — no
  // raw IDs in the UI). Fire-and-forget; IG has no public sender profile.
  if (event.object === 'page') {
    void enrichSenderProfile(pg, redis, channel, event).catch((e) =>
      logger.warn({ err: e, psid: event.senderId }, 'Sender profile enrichment failed'),
    );
  }
  // Instagram: numeric IGSIDs are not linkable — best-effort fetch the
  // public @username so the contact card can link to the profile.
  if (event.object === 'instagram') {
    void enrichInstagramSender(pg, redis, channel, event).catch((e) =>
      logger.warn({ err: e, igsid: event.senderId }, 'Instagram sender enrichment failed'),
    );
  }

  return { conversationId, messageId, created: true };
}

/** Apply an emoji reaction to the referenced message (metadata.meta.reaction). */
export async function applyMetaReaction(
  pg: Pool,
  redis: RedisClientType | undefined,
  channel: MetaChannelRow,
  event: MetaReactionEvent,
): Promise<boolean> {
  // Customers react to OUR outbound messages too — match by mid alone.
  const { rows } = await pg.query<{ id: string; metadata: Record<string, unknown>; conversation_id: string }>(
    'SELECT id, metadata, conversation_id FROM messages WHERE external_id = $1 LIMIT 1',
    [event.mid],
  );
  const row = rows[0];
  if (!row) return false;
  const prevMeta = { ...(((row.metadata ?? {}).meta ?? {}) as Record<string, unknown>) };
  if (event.reaction) prevMeta.reaction = event.reaction;
  else delete prevMeta.reaction;
  const meta = { ...(row.metadata ?? {}), meta: prevMeta };
  await pg.query('UPDATE messages SET metadata = $2 WHERE id = $1', [row.id, meta]);
  if (redis) {
    await redis.publish(`conversation:${row.conversation_id}:messages`, JSON.stringify({
      type: 'message_updated',
      message: { id: row.id, conversation_id: row.conversation_id, metadata: meta },
    })).catch(() => undefined);
  }
  return true;
}

/** Apply delivery/read receipts to our outbound messages. */
export async function applyMetaReceipt(
  pg: Pool,
  channel: MetaChannelRow,
  event: MetaReceiptEvent,
): Promise<void> {
  if (event.receipt === 'delivered') {
    if (event.mids.length > 0) {
      await pg.query(
        `UPDATE messages SET delivered_at = COALESCE(delivered_at, to_timestamp($2))
         WHERE external_id = ANY($1) AND direction = 'outbound' AND delivered_at IS NULL`,
        [event.mids, Math.floor(event.timestamp / 1000)],
      );
    } else if (event.watermark) {
      await pg.query(
        `UPDATE messages m SET delivered_at = COALESCE(m.delivered_at, to_timestamp($2))
         FROM conversations c
         WHERE m.conversation_id = c.id AND c.channel_id = $1
           AND m.direction = 'outbound' AND m.created_at <= to_timestamp($2)
           AND m.delivered_at IS NULL`,
        [channel.id, Math.floor(event.watermark / 1000)],
      );
    }
    return;
  }
  // read watermark: everything outbound on this channel sent before it
  const watermark = event.watermark ?? event.timestamp;
  await pg.query(
    `UPDATE messages m SET read_at = COALESCE(m.read_at, to_timestamp($2))
     FROM conversations c
     WHERE m.conversation_id = c.id AND c.channel_id = $1
       AND m.direction = 'outbound' AND m.created_at <= to_timestamp($2)
       AND m.read_at IS NULL`,
    [channel.id, Math.floor(watermark / 1000)],
  );
}

/**
 * Fetch the human profile behind a Facebook PSID (Messenger Profile API,
 * pages_messaging permission) and update the conversation + contact card.
 */
export async function enrichSenderProfile(
  pg: Pool,
  redis: RedisClientType | undefined,
  channel: MetaChannelRow,
  event: MetaMessagingEvent,
): Promise<void> {
  let pageToken: string | undefined;
  try {
    const decrypted = decryptCredentials(channel.credentials ?? {}) as Record<string, unknown>;
    pageToken = typeof decrypted.pageAccessToken === 'string' ? decrypted.pageAccessToken : undefined;
  } catch {
    return;
  }
  if (!pageToken) return;
  const url = metaGraphUrl(config.meta.apiVersion, `/${event.senderId}`, {
    fields: 'first_name,last_name,profile_pic',
    access_token: pageToken,
  });
  const res = await fetch(url);
  if (!res.ok) return;
  const profile = (await res.json().catch(() => null)) as
    | { first_name?: string; last_name?: string; profile_pic?: string }
    | null;
  if (!profile) return;
  const name = [profile.first_name, profile.last_name].filter(Boolean).join(' ').trim();
  if (!name) return;

  const convoExternalId = `meta:${event.pageId}:${event.senderId}`;
  const convo = await pg.query<{ id: string; participant_data: Record<string, unknown> }>(
    'SELECT id, participant_data FROM conversations WHERE channel_id = $1 AND external_id = $2 LIMIT 1',
    [channel.id, convoExternalId],
  );
  if (convo.rows[0]) {
    const participant = {
      ...(convo.rows[0].participant_data ?? {}),
      name,
      source: 'page',
      ...(profile.profile_pic ? { avatarUrl: profile.profile_pic, avatar: profile.profile_pic } : {}),
    };
    await pg.query(
      'UPDATE conversations SET participant_data = $2 WHERE id = $1',
      [convo.rows[0].id, participant],
    );
    if (redis) {
      await redis.publish(`conversation:${convo.rows[0].id}:updates`, JSON.stringify({
        type: 'conversation_updated',
        conversation: { id: convo.rows[0].id, participant_data: participant },
      })).catch(() => undefined);
    }
  }
  // Contact card: name + avatar (matched by the identity's source_id).
  await pg.query(
    `UPDATE contacts SET name = $2, updated_at = NOW()
     WHERE id IN (
       SELECT ci.contact_id FROM contact_identities ci WHERE ci.source_id = $1
     ) AND (name IS NULL OR name = '' OR name = $1)`,
    [event.senderId, name],
  );
  if (profile.profile_pic) {
    await pg.query(
      `UPDATE contacts SET avatar_url = COALESCE(avatar_url, $2), updated_at = NOW()
       WHERE id IN (
         SELECT ci.contact_id FROM contact_identities ci WHERE ci.source_id = $1
       )`,
      [event.senderId, profile.profile_pic],
    );
  }
}

/** Best-effort Instagram sender enrichment: fetch username/name/avatar for
 *  an IGSID and stamp participant_data.username (+ contact name/avatar when
 *  still the raw numeric placeholder). Silent on any Graph failure — many
 *  IGSIDs legitimately have no public profile access. */
export async function enrichInstagramSender(
  pg: Pool,
  redis: RedisClientType | undefined,
  channel: MetaChannelRow,
  event: MetaMessagingEvent,
): Promise<void> {
  let pageToken: string | undefined;
  let standalone = false;
  try {
    const decrypted = decryptCredentials(channel.credentials ?? {}) as Record<string, unknown>;
    pageToken = typeof decrypted.pageAccessToken === 'string'
      ? decrypted.pageAccessToken
      : (typeof decrypted.accessToken === 'string' ? decrypted.accessToken : undefined);
    standalone = decrypted.instagramLogin === 'true' || decrypted.connectionMethod === 'instagram_login';
  } catch {
    return;
  }
  if (!pageToken) return;
  const url = standalone
    ? `https://graph.instagram.com/${instagramLoginApiVersion()}/${encodeURIComponent(event.senderId)}?fields=username,name,profile_picture_url`
    : metaGraphUrl(config.meta.apiVersion, `/${event.senderId}`, {
        fields: 'username,name,profile_picture_url',
        access_token: pageToken,
      });
  const res = await fetch(url, standalone ? { headers: { Authorization: `Bearer ${pageToken}` } } : undefined).catch(() => null);
  if (!res || !res.ok) return;
  const profile = (await res.json().catch(() => null)) as
    | { username?: string; name?: string; profile_picture_url?: string }
    | null;
  if (!profile?.username) return;

  const convoExternalId = `meta:${event.pageId}:${event.senderId}`;
  const convo = await pg.query<{ id: string; participant_data: Record<string, unknown> }>(
    'SELECT id, participant_data FROM conversations WHERE channel_id = $1 AND external_id = $2 LIMIT 1',
    [channel.id, convoExternalId],
  );
  if (convo.rows[0]) {
    const participant = {
      ...(convo.rows[0].participant_data ?? {}),
      username: profile.username,
      name: profile.name || profile.username,
      source: 'instagram',
      ...(profile.profile_picture_url ? { avatarUrl: profile.profile_picture_url, avatar: profile.profile_picture_url } : {}),
    };
    await pg.query(
      'UPDATE conversations SET participant_data = $2 WHERE id = $1',
      [convo.rows[0].id, participant],
    );
    if (redis) {
      await redis.publish(`conversation:${convo.rows[0].id}:updates`, JSON.stringify({
        type: 'conversation_updated',
        conversation: { id: convo.rows[0].id, participant_data: participant },
      })).catch(() => undefined);
    }
  }
  await pg.query(
    `UPDATE contacts SET
       name = CASE WHEN name IS NULL OR name = '' OR name = $1 THEN $2 ELSE name END,
       updated_at = NOW()
     WHERE id IN (
       SELECT ci.contact_id FROM contact_identities ci WHERE ci.source_id = $1
     )`,
    [event.senderId, profile.name || profile.username],
  );
  if (profile.profile_picture_url) {
    await pg.query(
      `UPDATE contacts SET avatar_url = COALESCE(avatar_url, $2), updated_at = NOW()
       WHERE id IN (
         SELECT ci.contact_id FROM contact_identities ci WHERE ci.source_id = $1
       )`,
      [event.senderId, profile.profile_picture_url],
    );
  }
}

function guessContentType(metaType: string): string {
  switch (metaType) {
    case 'image': return 'image/png';
    case 'audio': return 'audio/ogg';
    case 'video': return 'video/mp4';
    case 'sticker': return 'image/webp';
    default: return 'application/octet-stream';
  }
}

/** Subscribe the Page to the app so messaging events flow (best-effort). */
export async function subscribePageToApp(pageId: string, pageAccessToken: string): Promise<boolean> {
  try {
    const url = metaGraphUrl(config.meta.apiVersion, `/${pageId}/subscribed_apps`, { access_token: pageAccessToken });
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ subscribed_fields: ['messages', 'messaging_postbacks', 'message_deliveries', 'message_reactions', 'message_reads'] }),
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
