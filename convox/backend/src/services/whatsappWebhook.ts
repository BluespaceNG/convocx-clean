import type { Pool } from 'pg';
import { config } from '../config';
import { logger } from '../config/logger';
import { evaluateAutomation } from './automation';
import { notifyNewInboundMessage } from './push';
import { maybeAutoReply } from './autoReply';
import { decryptCredentials } from '../utils/crypto';

export interface WhatsAppInboundEvent {
  phoneNumberId: string;
  displayPhoneNumber?: string;
  from: string;
  contactName?: string;
  messageId: string;
  text: string;
  timestamp: number;
  messageType: string;
  /** Inbound media (Cloud API media id — bytes fetched at ingest). */
  media?: { id: string; mimeType?: string; filename?: string; caption?: string };
  /** Emoji reaction to an earlier message ('' emoji = reaction removed). */
  reaction?: { mid: string; emoji: string };
}

export interface WhatsAppCallEvent {
  phoneNumberId: string;
  callId: string;
  from: string;
  status: string;
  direction: string;
  timestamp: number;
}

export interface WhatsAppStatusEvent {
  phoneNumberId: string;
  /** wamid of our outbound message. */
  messageId: string;
  status: 'sent' | 'delivered' | 'read' | 'failed';
  timestamp: number;
}

interface WhatsAppChange {
  field?: string;
  value?: {
    messaging_product?: string;
    metadata?: { display_phone_number?: string; phone_number_id?: string };
    contacts?: Array<{ profile?: { name?: string }; wa_id?: string }>;
    messages?: Array<{
      from?: string;
      id?: string;
      timestamp?: string;
      type?: string;
      text?: { body?: string };
      image?: { id?: string; mime_type?: string; caption?: string };
      video?: { id?: string; mime_type?: string; caption?: string };
      audio?: { id?: string; mime_type?: string; caption?: string };
      document?: { id?: string; mime_type?: string; caption?: string; filename?: string };
      sticker?: { id?: string; mime_type?: string };
      reaction?: { message_id?: string; emoji?: string };
    }>;
    statuses?: Array<{
      id?: string;
      status?: string;
      timestamp?: string;
      recipient_id?: string;
    }>;
    calls?: Array<{
      id?: string;
      from?: string;
      to?: string;
      status?: string;
      direction?: string;
      timestamp?: string;
    }>;
  };
}

/** Extract a readable body from a Cloud API message (text, captioned media, fallback label). */
export function whatsAppBodyText(m: NonNullable<NonNullable<WhatsAppChange['value']>['messages']>[number]): string {
  if (m.type === 'reaction') return '';
  if (typeof m.text?.body === 'string') return m.text.body;
  const caption = m.image?.caption ?? m.video?.caption ?? m.audio?.caption ?? m.document?.caption;
  if (caption) return caption;
  if (m.document?.filename) return `📄 ${m.document.filename}`;
  const label = (m.type ?? 'message').charAt(0).toUpperCase() + (m.type ?? 'message').slice(1);
  return `📎 ${label}`;
}

/** Parse a WhatsApp Cloud API webhook (object whatsapp) into inbound events. */
export function parseWhatsAppWebhookEvents(payload: unknown): WhatsAppInboundEvent[] {
  if (!payload || typeof payload !== 'object') return [];
  const body = payload as { object?: string; entry?: Array<{ changes?: WhatsAppChange[] }> };
  if (body.object !== 'whatsapp' && body.object !== 'whatsapp_business_account') return [];
  const out: WhatsAppInboundEvent[] = [];
  for (const entry of body.entry ?? []) {
    for (const change of entry.changes ?? []) {
      if (change.field && change.field !== 'messages') continue;
      const value = change.value;
      const phoneNumberId = value?.metadata?.phone_number_id;
      if (!phoneNumberId || !Array.isArray(value?.messages)) continue;
      const names = new Map<string, string>();
      for (const c of value.contacts ?? []) {
        if (c.wa_id && c.profile?.name) names.set(c.wa_id, c.profile.name);
      }
      for (const m of value.messages ?? []) {
        if (!m.from || !m.id) continue;
        const mediaObj = m.image ?? m.video ?? m.audio ?? m.document ?? m.sticker;
        out.push({
          phoneNumberId,
          displayPhoneNumber: value.metadata?.display_phone_number,
          from: m.from,
          contactName: names.get(m.from),
          messageId: m.id,
          text: whatsAppBodyText(m),
          timestamp: m.timestamp ? Number(m.timestamp) * 1000 : Date.now(),
          messageType: m.type ?? 'text',
          ...(mediaObj?.id ? { media: { id: mediaObj.id, mimeType: mediaObj.mime_type, filename: (m.document as { filename?: string } | undefined)?.filename, caption: (mediaObj as { caption?: string }).caption } } : {}),
          ...(m.type === 'reaction' && m.reaction?.message_id ? { reaction: { mid: m.reaction.message_id, emoji: m.reaction.emoji ?? '' } } : {}),
        });
      }
    }
  }
  return out;
}

/** Parse WhatsApp calling webhooks (field=calls): call state transitions
 *  (ringing → ongoing → ended/rejected) for inbound + outbound calls. */
export function parseWhatsAppCallEvents(payload: unknown): WhatsAppCallEvent[] {
  if (!payload || typeof payload !== 'object') return [];
  const body = payload as { object?: string; entry?: Array<{ changes?: WhatsAppChange[] }> };
  if (body.object !== 'whatsapp' && body.object !== 'whatsapp_business_account') return [];
  const out: WhatsAppCallEvent[] = [];
  for (const entry of body.entry ?? []) {
    for (const change of entry.changes ?? []) {
      if (change.field && change.field !== 'calls') continue;
      const value = change.value;
      const phoneNumberId = value?.metadata?.phone_number_id;
      if (!phoneNumberId || !Array.isArray(value?.calls)) continue;
      for (const c of value.calls) {
        if (!c.id || !c.from) continue;
        out.push({
          phoneNumberId,
          callId: c.id,
          from: c.from,
          status: c.status ?? 'ringing',
          direction: c.direction ?? 'user_initiated',
          timestamp: c.timestamp ? Number(c.timestamp) * 1000 : Date.now(),
        });
      }
    }
  }
  return out;
}

/** Parse WhatsApp status callbacks (sent/delivered/read) for outbound receipts. */
export function parseWhatsAppStatusEvents(payload: unknown): WhatsAppStatusEvent[] {
  if (!payload || typeof payload !== 'object') return [];
  const body = payload as { object?: string; entry?: Array<{ changes?: WhatsAppChange[] }> };
  if (body.object !== 'whatsapp' && body.object !== 'whatsapp_business_account') return [];
  const out: WhatsAppStatusEvent[] = [];
  for (const entry of body.entry ?? []) {
    for (const change of entry.changes ?? []) {
      if (change.field && change.field !== 'messages') continue;
      const value = change.value;
      const phoneNumberId = value?.metadata?.phone_number_id;
      if (!phoneNumberId || !Array.isArray(value?.statuses)) continue;
      for (const s of value.statuses ?? []) {
        if (!s.id || !s.status) continue;
        if (!['sent', 'delivered', 'read', 'failed'].includes(s.status)) continue;
        out.push({
          phoneNumberId,
          messageId: s.id,
          status: s.status as 'sent' | 'delivered' | 'read' | 'failed',
          timestamp: s.timestamp ? Number(s.timestamp) * 1000 : Date.now(),
        });
      }
    }
  }
  return out;
}

export interface WhatsAppChannelRow {
  id: string;
  name: string;
  platform: string;
  account_id: string;
  workspace_id: string | null;
  credentials: Record<string, unknown>;
}

/** Match an event to the native channel provisioned for that phone number id. */
export async function findWhatsAppChannel(
  pg: Pool,
  event: WhatsAppInboundEvent,
): Promise<WhatsAppChannelRow | null> {
  const { rows } = await pg.query<WhatsAppChannelRow>(
    `SELECT id, name, platform, account_id, workspace_id, credentials
     FROM channels
     WHERE is_active = true AND platform = 'whatsapp'`,
  );
  for (const row of rows) {
    let creds: Record<string, unknown>;
    try {
      creds = decryptCredentials(row.credentials ?? {}) as Record<string, unknown>;
    } catch {
      continue;
    }
    if (typeof creds.phoneNumberId === 'string' && creds.phoneNumberId === event.phoneNumberId) return row;
  }
  return null;
}

export interface WhatsAppIngestResult {
  conversationId: string;
  messageId: string;
  created: boolean;
}

/** Idempotent upsert of one inbound WhatsApp event (wamid = external_id). */
export async function ingestWhatsAppEvent(
  pg: Pool,
  redis: { publish: (channel: string, message: string) => Promise<unknown> } | undefined,
  channel: WhatsAppChannelRow,
  event: WhatsAppInboundEvent,
): Promise<WhatsAppIngestResult> {
  // Emoji reactions are NOT new messages: apply to the reacted-to message
  // (metadata.meta.reaction, same key the FE renders for Meta reactions) and
  // broadcast message_updated. Unknown targets are dropped silently.
  if (event.reaction) {
    const target = await pg.query<{ id: string; metadata: Record<string, unknown>; conversation_id: string }>(
      'SELECT id, metadata, conversation_id FROM messages WHERE external_id = $1 LIMIT 1',
      [event.reaction.mid],
    );
    const row = target.rows[0];
    if (!row) return { conversationId: '', messageId: '', created: false };
    const prevMeta = { ...(((row.metadata ?? {}).meta ?? {}) as Record<string, unknown>) };
    if (event.reaction.emoji) prevMeta.reaction = event.reaction.emoji;
    else delete prevMeta.reaction;
    const meta = { ...(row.metadata ?? {}), meta: prevMeta };
    await pg.query('UPDATE messages SET metadata = $2 WHERE id = $1', [row.id, meta]);
    if (redis) {
      const upd = JSON.stringify({ type: 'message_updated', message: { id: row.id, conversation_id: row.conversation_id, metadata: meta } });
      await Promise.all([
        redis.publish(`conversation:${row.conversation_id}:messages`, upd).catch(() => undefined),
        redis.publish(`account:${channel.account_id}:updates`, upd).catch(() => undefined),
      ]);
    }
    return { conversationId: row.conversation_id, messageId: row.id, created: false };
  }

  const convoExternalId = `whatsapp:${event.phoneNumberId}:${event.from}`;
  const existingConvo = await pg.query<{ id: string }>(
    'SELECT id FROM conversations WHERE channel_id = $1 AND external_id = $2 LIMIT 1',
    [channel.id, convoExternalId],
  );
  let conversationId = existingConvo.rows[0]?.id;
  if (!conversationId) {
    const contactName = event.contactName || event.from;
    const created = await pg.query<{ id: string }>(
      `INSERT INTO conversations (
         channel_id, external_id, subject, status, priority,
         participant_data, last_message_at, account_id, workspace_id
       ) VALUES ($1, $2, $3, 'open', 'normal', $4, to_timestamp($5), $6, $7)
       RETURNING id`,
      [
        channel.id,
        convoExternalId,
        `WhatsApp — ${contactName}`.slice(0, 500),
        JSON.stringify({ name: contactName, phone: event.from, whatsapp: true }),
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

  // Inbound media: resolve the Cloud API media URL with the channel token,
  // download the bytes, and persist them in object storage (attachments
  // both ways — previously inbound WA media arrived as a text label only).
  const attachments: Array<{ fileType: string; dataUrl: string; name?: string }> = [];
  if (event.media?.id) {
    try {
      const creds = decryptCredentials(channel.credentials ?? {}) as Record<string, string>;
      const token = creds.accessToken ?? '';
      const metaRes = await fetch(`https://graph.facebook.com/${config.meta.apiVersion}/${event.media.id}?access_token=${encodeURIComponent(token)}`, { signal: AbortSignal.timeout(15_000) });
      const metaJson = (await metaRes.json().catch(() => ({}))) as { url?: string; mime_type?: string; error?: { message?: string } };
      if (metaJson.url && token) {
        const fileRes = await fetch(metaJson.url, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(30_000) });
        if (fileRes.ok) {
          const buf = Buffer.from(await fileRes.arrayBuffer());
          const mime = metaJson.mime_type || event.media.mimeType || fileRes.headers.get('Content-Type') || 'application/octet-stream';
          const ext = mime.split('/')[1]?.split(';')[0] || 'bin';
          const { storeAttachmentBestEffort } = await import('./objectStore');
          const stored = await storeAttachmentBestEffort(
            `whatsapp/${event.phoneNumberId}/${event.messageId}.${ext}`,
            buf, mime, metaJson.url, event.media.filename,
          );
          attachments.push({ fileType: stored.fileType, dataUrl: stored.dataUrl, name: stored.name });
        }
      }
    } catch (err) {
      logger.warn({ err, wamid: event.messageId }, 'WhatsApp inbound media download failed');
    }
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
        whatsapp: { phoneNumberId: event.phoneNumberId, from: event.from, type: event.messageType },
        ...(attachments.length ? { attachments } : {}),
      }),
      JSON.stringify({ name: event.contactName || event.from, phone: event.from, type: 'contact' }),
      channel.workspace_id,
      createdAt,
    ],
  );
  const messageId = inserted.rows[0].id;
  void evaluateAutomation(pg as unknown as import('pg').Pool, {
    conversationId, accountId: channel.account_id, workspaceId: channel.workspace_id,
    channelId: channel.id, body: event.text,
  }).catch(() => undefined);
  void notifyNewInboundMessage(pg as unknown as import('pg').Pool, { conversationId, accountId: channel.account_id, workspaceId: channel.workspace_id, senderName: event.contactName || event.from, snippet: event.text }).catch(() => undefined);
  void maybeAutoReply(pg as unknown as import('pg').Pool, undefined, { conversationId, accountId: channel.account_id, workspaceId: channel.workspace_id, channelId: channel.id }).catch(() => undefined);

  await pg.query(
    'UPDATE conversations SET last_message_at = $2, updated_at = NOW() WHERE id = $1',
    [conversationId, createdAt],
  );

  if (redis) {
    const msgEvent = JSON.stringify({
      type: 'new_message',
      message: { id: messageId, conversation_id: conversationId, direction: 'inbound', body: event.text, sender_data: { name: event.contactName || event.from }, metadata: attachments.length ? { attachments } : undefined, created_at: createdAt },
    });
    const convoEvent = JSON.stringify({
      type: 'conversation_updated',
      conversation: { id: conversationId, last_message_preview: event.text.slice(0, 120), last_message_at: createdAt },
    });
    await Promise.all([
      redis.publish(`conversation:${conversationId}:messages`, msgEvent),
      redis.publish(`conversation:${conversationId}:updates`, convoEvent),
      redis.publish(`account:${channel.account_id}:updates`, convoEvent),
      // Account-channel new_message: clients without a conversation
      // subscription still append the message live.
      redis.publish(`account:${channel.account_id}:updates`, msgEvent),
    ].map((p) => Promise.resolve(p).catch((e) => logger.error({ err: e }, 'WhatsApp webhook Redis publish failed'))));
  }
  return { conversationId, messageId, created: true };
}


/** Ingest a WhatsApp call state event: ringing creates the call message,
 *  later transitions update its metadata (single row per call). */
export async function ingestWhatsAppCallEvent(
  pg: Pool,
  redis: { publish: (channel: string, message: string) => Promise<unknown> } | undefined,
  channel: WhatsAppChannelRow,
  event: WhatsAppCallEvent,
): Promise<{ conversationId: string; messageId: string; created: boolean }> {
  const convoExternalId = `whatsapp:${event.phoneNumberId}:${event.from}`;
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
        `WhatsApp — ${event.from}`.slice(0, 500),
        JSON.stringify({ name: event.from, phone: event.from, providerId: event.from, whatsapp: true }),
        Math.floor(event.timestamp / 1000),
        channel.account_id,
        channel.workspace_id,
      ],
    );
    conversationId = created.rows[0].id;
  }

  const callExternalId = `call:${event.callId}`;
  const labelFor = (status: string): string => {
    if (status === 'ringing') return 'Incoming voice call';
    if (status === 'ongoing' || status === 'connected') return 'Voice call in progress';
    if (status === 'rejected') return 'Voice call rejected';
    return 'Voice call ended';
  };
  const callMeta = { callId: event.callId, status: event.status, direction: event.direction, from: event.from };
  const existingMsg = await pg.query<{ id: string; metadata: Record<string, unknown> }>(
    'SELECT id, metadata FROM messages WHERE conversation_id = $1 AND external_id = $2 LIMIT 1',
    [conversationId, callExternalId],
  );
  const createdAt = new Date(event.timestamp).toISOString();
  let messageId: string;
  let created: boolean;
  if (existingMsg.rows[0]) {
    messageId = existingMsg.rows[0].id;
    created = false;
    const meta = { ...(existingMsg.rows[0].metadata ?? {}), call: callMeta };
    await pg.query('UPDATE messages SET metadata = $2, body = $3 WHERE id = $1', [
      messageId,
      meta,
      `📞 ${labelFor(event.status)}`,
    ]);
  } else {
    const inserted = await pg.query<{ id: string }>(
      `INSERT INTO messages (
         conversation_id, external_id, direction, body, metadata, sender_data, workspace_id, created_at, delivered_at
       ) VALUES ($1, $2, 'inbound', $3, $4, $5, $6, $7, $7)
       RETURNING id`,
      [
        conversationId,
        callExternalId,
        `📞 ${labelFor(event.status)}`,
        JSON.stringify({ call: callMeta }),
        JSON.stringify({ name: event.from, type: 'contact' }),
        channel.workspace_id,
        createdAt,
      ],
    );
    messageId = inserted.rows[0].id;
    created = true;
    await pg.query(
      'UPDATE conversations SET last_message_at = $2, updated_at = NOW() WHERE id = $1',
      [conversationId, createdAt],
    );
  }

  if (redis) {
    const evt = created
      ? JSON.stringify({ type: 'new_message', message: { id: messageId, conversation_id: conversationId, direction: 'inbound', body: `📞 ${labelFor(event.status)}`, metadata: { call: callMeta }, created_at: createdAt } })
      : JSON.stringify({ type: 'message_updated', message: { id: messageId, conversation_id: conversationId, metadata: { call: callMeta } } });
    await Promise.all([
      redis.publish(`conversation:${conversationId}:messages`, evt).catch(() => undefined),
      redis.publish(`account:${channel.account_id}:updates`, evt).catch(() => undefined),
    ]);
  }
  return { conversationId, messageId, created };
}

