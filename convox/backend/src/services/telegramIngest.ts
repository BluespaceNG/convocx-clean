/**
 * Telegram inbound ingestion via Bot API long-polling (getUpdates).
 *
 * There is no webhook route for Telegram (the bot token is per-channel and
 * the public URL differs per environment), so a background poller mirrors
 * the X/Bluesky pattern: every tick, for each active telegram channel,
 * fetch pending updates from the stored offset, upsert conversation +
 * message rows (keyed by chat id / Telegram message id), publish live
 * events, and persist the new offset in platform_metadata.
 *
 * Customers reach the business by opening the bot (t.me/<botusername>)
 * and sending /start or any message — Telegram delivers those here.
 * Outbound replies go through the Bot API sendMessage branch in
 * routes/conversations.ts.
 */
import crypto from 'crypto';
import type { Pool, PoolClient } from 'pg';
import { logger } from '../config/logger';
import { decryptCredentials } from '../utils/crypto';
import { setTelegramWebhook } from './telegramApi';
import { evaluateAutomation } from './automation';
import { notifyNewInboundMessage } from './push';
import { maybeAutoReply } from './autoReply';

interface TelegramChannelRow {
  id: string;
  name: string;
  credentials: Record<string, unknown>;
  platform_metadata: Record<string, unknown> | null;
  account_id: string;
  workspace_id: string | null;
  created_by: string | null;
  created_at?: string;
}

interface TgUser {
  id: number;
  first_name?: string;
  last_name?: string;
  username?: string;
}
interface TgReaction {
  type?: string;
  emoji?: string;
}
interface TgMessage {
  message_id: number;
  date: number;
  text?: string;
  caption?: string;
  chat: { id: number; type?: string };
  from?: TgUser;
  reply_to_message?: { message_id: number; text?: string; caption?: string };
}
interface TgMessageReactionUpdate {
  chat?: { id?: number };
  message_id?: number;
  date?: number;
  old_reaction?: TgReaction[];
  new_reaction?: TgReaction[];
}
interface TgUpdate {
  update_id: number;
  message?: TgMessage;
  message_reaction?: TgMessageReactionUpdate;
}

type RedisPublisher = { publish: (channel: string, message: string) => Promise<unknown> } | undefined;

async function withChannelSession<T>(
  pool: Pool,
  channel: TelegramChannelRow,
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("SELECT set_config('app.workspace_id', $1, false)", [channel.workspace_id ?? '']);
    let userId: string | null = null;
    if (channel.workspace_id) {
      const m = await client.query<{ id: string }>(
        `SELECT wm.user_id AS id FROM workspace_members wm
         WHERE wm.workspace_id = $1 AND wm.status = 'active'
         ORDER BY (wm.user_id = $2::uuid) DESC NULLS LAST, wm.joined_at ASC NULLS LAST LIMIT 1`,
        [channel.workspace_id, channel.created_by || null],
      );
      userId = m.rows[0]?.id ?? null;
    }
    if (!userId) {
      const u = await client.query<{ id: string }>(
        'SELECT id FROM users WHERE account_id = $1 ORDER BY created_at ASC LIMIT 1',
        [channel.account_id],
      );
      userId = u.rows[0]?.id ?? null;
    }
    await client.query("SELECT set_config('app.user_id', $1, false)", [userId ?? '']);
    return await fn(client);
  } finally {
    await client.query("SELECT set_config('app.workspace_id', NULL, false)").catch(() => {});
    await client.query("SELECT set_config('app.user_id', NULL, false)").catch(() => {});
    client.release();
  }
}

function botTokenOf(channel: TelegramChannelRow): string {
  try {
    const creds = decryptCredentials(channel.credentials ?? {}) as Record<string, string>;
    return typeof creds.botToken === 'string' ? creds.botToken.trim() : '';
  } catch {
    return '';
  }
}

async function ingestReactionUpdate(
  client: PoolClient,
  channel: TelegramChannelRow,
  update: TgMessageReactionUpdate,
  redis: RedisPublisher,
): Promise<boolean> {
  const chatId = update.chat?.id ? String(update.chat.id) : '';
  if (!chatId || !update.message_id) return false;
  const convo = await client.query<{ id: string }>(
    'SELECT id FROM conversations WHERE channel_id = $1 AND external_id = $2 LIMIT 1',
    [channel.id, `telegram:${chatId}`],
  );
  const conversationId = convo.rows[0]?.id;
  if (!conversationId) return false;
  const msg = await client.query<{ id: string; conversation_id: string; metadata: Record<string, unknown> | null }>(
    'SELECT id, conversation_id, metadata FROM messages WHERE conversation_id = $1 AND external_id = $2 LIMIT 1',
    [conversationId, `tg:${chatId}:${update.message_id}`],
  );
  const row = msg.rows[0];
  if (!row) return false;
  const emoji = (update.new_reaction ?? []).find((r) => r?.type === 'emoji' && r.emoji)?.emoji ?? null;
  const existing = (row.metadata ?? {}) as Record<string, unknown>;
  const prevMeta = { ...((existing.meta ?? {}) as Record<string, unknown>) };
  if (emoji) prevMeta.reaction = emoji;
  else delete prevMeta.reaction;
  const nextMeta = { ...existing };
  if (Object.keys(prevMeta).length > 0) nextMeta.meta = prevMeta;
  else delete nextMeta.meta;
  await client.query('UPDATE messages SET metadata = $2 WHERE id = $1', [row.id, nextMeta]);
  if (redis) {
    const upd = JSON.stringify({
      type: 'message_updated',
      message: { id: row.id, conversation_id: row.conversation_id, metadata: nextMeta },
    });
    await Promise.all([
      redis.publish(`conversation:${row.conversation_id}:messages`, upd).catch(() => undefined),
      redis.publish(`account:${channel.account_id}:updates`, upd).catch(() => undefined),
    ]);
  }
  return true;
}

async function ingestUpdate(
  client: PoolClient,
  channel: TelegramChannelRow,
  update: TgUpdate,
  redis: RedisPublisher,
): Promise<boolean> {
  if (update.message_reaction) {
    await ingestReactionUpdate(client, channel, update.message_reaction, redis);
    return false;
  }
  const msg = update.message;
  if (!msg || !msg.chat?.id) return false;
  const text = msg.text ?? msg.caption ?? '';
  if (!text.trim()) return false;
  const chatId = String(msg.chat.id);
  const from: TgUser | undefined = msg.from;
  const name = [from?.first_name, from?.last_name].filter(Boolean).join(' ').trim()
    || from?.username || chatId;
  const externalId = `telegram:${chatId}`;
  const messageExternalId = `tg:${chatId}:${msg.message_id}`;

  const existingConvo = await client.query<{ id: string }>(
    'SELECT id FROM conversations WHERE channel_id = $1 AND external_id = $2 LIMIT 1',
    [channel.id, externalId],
  );
  let conversationId = existingConvo.rows[0]?.id;
  if (!conversationId) {
    const participant = {
      name,
      username: from?.username ?? null,
      providerId: chatId,
      external_id: chatId,
      source: 'telegram',
    };
    const created = await client.query<{ id: string }>(
      `INSERT INTO conversations (
         channel_id, external_id, subject, status, priority,
         participant_data, last_message_at, account_id, workspace_id
       ) VALUES ($1, $2, $3, 'open', 'normal', $4, NOW(), $5, $6)
       RETURNING id`,
      [
        channel.id,
        externalId,
        `Telegram — ${name}`.slice(0, 500),
        JSON.stringify(participant),
        channel.account_id,
        channel.workspace_id,
      ],
    );
    conversationId = created.rows[0].id;
  }

  const existingMsg = await client.query<{ id: string }>(
    'SELECT id FROM messages WHERE conversation_id = $1 AND external_id = $2 LIMIT 1',
    [conversationId, messageExternalId],
  );
  if (existingMsg.rows[0]) return false;

  const createdAt = new Date((msg.date ?? Math.floor(Date.now() / 1000)) * 1000).toISOString();
  const inboundMeta: Record<string, unknown> = {
    telegram: { chatId, messageId: msg.message_id, username: from?.username ?? null },
  };
  if (msg.reply_to_message?.message_id) {
    inboundMeta.meta = {
      replyTo: {
        mid: `tg:${chatId}:${msg.reply_to_message.message_id}`,
        snippet: (msg.reply_to_message.text ?? msg.reply_to_message.caption ?? '').slice(0, 120) || null,
      },
    };
  }
  const senderData = { name, type: 'contact' };
  const inserted = await client.query<{ id: string }>(
    `INSERT INTO messages (
       conversation_id, external_id, direction, body, metadata, sender_data, workspace_id, created_at, delivered_at
     ) VALUES ($1, $2, 'inbound', $3, $4, $5, $6, $7, $7)
     RETURNING id`,
    [
      conversationId,
      messageExternalId,
      text,
      JSON.stringify(inboundMeta),
      JSON.stringify(senderData),
      channel.workspace_id,
      createdAt,
    ],
  );
  await client.query(
    'UPDATE conversations SET last_message_at = $2, updated_at = NOW() WHERE id = $1',
    [conversationId, createdAt],
  );
  if (redis && inserted.rows[0]) {
    const message = {
      id: inserted.rows[0].id,
      conversation_id: conversationId,
      external_id: messageExternalId,
      direction: 'inbound',
      body: text,
      html_body: null,
      metadata: inboundMeta,
      sender_data: senderData,
      delivered_at: createdAt,
      read_at: null,
      created_at: createdAt,
      is_private: false,
    };
    const msgEvent = JSON.stringify({ type: 'new_message', message });
    const convoEvent = JSON.stringify({
      type: 'conversation_updated',
      conversation: {
        id: conversationId,
        last_message_preview: text.slice(0, 120),
        last_message_at: createdAt,
        last_message_direction: 'inbound',
      },
    });
    await Promise.all([
      redis.publish(`conversation:${conversationId}:messages`, msgEvent),
      redis.publish(`conversation:${conversationId}:updates`, convoEvent),
      redis.publish(`account:${channel.account_id}:updates`, convoEvent),
      redis.publish(`account:${channel.account_id}:updates`, msgEvent),
    ].map((p) => Promise.resolve(p).catch((e) => logger.error({ err: e, channelId: channel.id }, 'Telegram Redis publish failed'))));
  }
  void evaluateAutomation(client as unknown as Pool, {
    conversationId, accountId: channel.account_id, workspaceId: channel.workspace_id,
    channelId: channel.id, body: text,
  }).catch(() => undefined);
  void notifyNewInboundMessage(client as unknown as Pool, { conversationId, accountId: channel.account_id, workspaceId: channel.workspace_id, senderName: name, snippet: text }).catch(() => undefined);
  void maybeAutoReply(client as unknown as Pool, undefined, { conversationId, accountId: channel.account_id, workspaceId: channel.workspace_id, channelId: channel.id }).catch(() => undefined);
  return inserted.rows.length > 0;
}

function safeSecretEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

/**
 * Handle a Telegram webhook Update (push delivery). Verifies the per-channel
 * path/header secret, ingests the update with the same idempotent pipeline as
 * polling, and advances the stored offset for a clean polling fallback.
 */
export async function handleTelegramWebhook(
  pool: Pool,
  redis: RedisPublisher,
  channelId: string,
  pathSecret: string,
  headerSecret: string | undefined,
  update: TgUpdate,
): Promise<{ ok: boolean; status: number; newMessages: number; error?: string }> {
  if (!/^[0-9a-f-]{36}$/i.test(channelId)) return { ok: false, status: 404, newMessages: 0, error: 'Channel not found' };
  const result = await pool.query<TelegramChannelRow>(
    `SELECT id, name, credentials, platform_metadata, account_id, workspace_id,
            NULL::uuid AS created_by
     FROM channels WHERE id::text = $1 AND platform = 'telegram' AND is_active = true LIMIT 1`,
    [channelId],
  );
  const channel = result.rows[0];
  if (!channel) return { ok: false, status: 404, newMessages: 0, error: 'Channel not found' };
  const meta = (channel.platform_metadata ?? {}) as Record<string, unknown>;
  const expected = typeof meta.telegramWebhookSecret === 'string' ? meta.telegramWebhookSecret : '';
  if (!expected || !safeSecretEqual(pathSecret, expected) || (headerSecret && !safeSecretEqual(headerSecret, expected))) {
    return { ok: false, status: 403, newMessages: 0, error: 'Invalid webhook secret' };
  }
  if (!update || typeof update.update_id !== 'number') {
    return { ok: false, status: 400, newMessages: 0, error: 'Invalid update payload' };
  }
  let newMessages = 0;
  await withChannelSession(pool, channel, async (client) => {
    const inserted = await ingestUpdate(client, channel, update, redis);
    if (inserted) newMessages += 1;
  });
  const currentOffset = Number(meta.telegramOffset ?? 0) || 0;
  const nextMeta: Record<string, unknown> = {
    ...meta,
    telegramLastWebhookAt: new Date().toISOString(),
  };
  if (update.update_id >= currentOffset) nextMeta.telegramOffset = update.update_id + 1;
  await pool.query(
    'UPDATE channels SET platform_metadata = COALESCE(platform_metadata, \'{}\'::jsonb) || $2::jsonb WHERE id = $1',
    [channel.id, JSON.stringify(nextMeta)],
  );
  logger.info({ channelId: channel.id, updateId: update.update_id, newMessages }, 'Telegram webhook update processed');
  return { ok: true, status: 200, newMessages };
}

/** Register the channel's webhook when a base URL is configured. */
async function ensureTelegramWebhook(pool: Pool, channel: TelegramChannelRow, baseUrl: string | undefined): Promise<boolean> {
  if (!baseUrl) return false;
  const token = botTokenOf(channel);
  if (!token) return false;
  const cleanBase = baseUrl.replace(/\/+$/, '');
  const meta = (channel.platform_metadata ?? {}) as Record<string, unknown>;
  const existingSecret = typeof meta.telegramWebhookSecret === 'string' && /^[A-Za-z0-9_-]{16,256}$/.test(meta.telegramWebhookSecret)
    ? meta.telegramWebhookSecret
    : '';
  const secret = existingSecret || crypto.randomBytes(24).toString('hex');
  const url = `${cleanBase}/api/webhooks/telegram/${channel.id}/${secret}`;
  if (meta.telegramWebhookActive === true && meta.telegramWebhookUrl === url) return true;
  const registered = await setTelegramWebhook(token, url, secret);
  if (!registered.ok) {
    logger.warn({ channelId: channel.id, err: registered.error }, 'Telegram setWebhook failed; keeping polling fallback');
    return false;
  }
  const nextMeta = {
    ...meta,
    telegramWebhookSecret: secret,
    telegramWebhookUrl: url,
    telegramWebhookActive: true,
    telegramWebhookSetAt: new Date().toISOString(),
  };
  await pool.query(
    'UPDATE channels SET platform_metadata = COALESCE(platform_metadata, \'{}\'::jsonb) || $2::jsonb WHERE id = $1',
    [channel.id, JSON.stringify({ telegramWebhookSecret: secret, telegramWebhookUrl: url, telegramWebhookActive: true, telegramWebhookSetAt: nextMeta.telegramWebhookSetAt })],
  );
  channel.platform_metadata = nextMeta;
  logger.info({ channelId: channel.id, webhookUrl: url }, 'Telegram webhook registered');
  return true;
}

export async function pollTelegramChannel(
  pool: Pool,
  redis: { publish: (channel: string, message: string) => Promise<unknown> } | undefined,
  channel: TelegramChannelRow,
  opts: { longPollSeconds?: number } = {},
): Promise<{ newMessages: number }> {
  const token = botTokenOf(channel);
  if (!token) return { newMessages: 0 };
  const offset = Number(channel.platform_metadata?.telegramOffset ?? 0) || 0;
  const longPollSeconds = Math.max(0, Math.min(50, opts.longPollSeconds ?? 0));
  const params = new URLSearchParams({
    timeout: String(longPollSeconds),
    limit: '100',
    allowed_updates: JSON.stringify(['message', 'message_reaction']),
  });
  if (offset) params.set('offset', String(offset));
  const url = `https://api.telegram.org/bot${token}/getUpdates?${params.toString()}`;
  let res: Response;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout((longPollSeconds + 10) * 1000) });
  } catch {
    throw new Error('Telegram getUpdates request failed');
  }
  if (!res.ok) throw new Error(`Telegram getUpdates failed (HTTP ${res.status})`);
  const body = (await res.json().catch(() => null)) as { ok?: boolean; result?: TgUpdate[] } | null;
  const updates = body?.result ?? [];
  if (!body?.ok || updates.length === 0) return { newMessages: 0 };

  let newMessages = 0;
  let maxUpdateId = offset;
  await withChannelSession(pool, channel, async (client) => {
    for (const update of updates) {
      maxUpdateId = Math.max(maxUpdateId, update.update_id);
      try {
        const inserted = await ingestUpdate(client, channel, update, redis);
        if (inserted) newMessages += 1;
      } catch (err) {
        logger.warn({ err, channelId: channel.id, updateId: update.update_id }, 'Telegram update ingest failed');
      }
    }
  });

  if (maxUpdateId > offset) {
    const meta = { ...(channel.platform_metadata ?? {}), telegramOffset: maxUpdateId + 1 };
    await pool.query('UPDATE channels SET platform_metadata = $2 WHERE id = $1', [channel.id, JSON.stringify(meta)]);
  }
  return { newMessages };
}

/**
 * A Telegram bot token has exactly one getUpdates queue. If duplicate active
 * channels exist for the same bot (e.g. reconnecting the same bot in another
 * workspace), polling every row would let channels steal each other's updates
 * and even ingest the same updates into multiple workspaces. Pick one owner per
 * token, preferring the most recently created channel.
 */
export function selectTelegramPollChannels(channels: TelegramChannelRow[]): {
  picked: TelegramChannelRow[];
  skipped: string[];
} {
  const sorted = [...channels].sort((a, b) => {
    const at = Date.parse(a.created_at ?? '') || 0;
    const bt = Date.parse(b.created_at ?? '') || 0;
    return bt - at;
  });
  const seenTokens = new Set<string>();
  const picked: TelegramChannelRow[] = [];
  const skipped: string[] = [];
  for (const channel of sorted) {
    const token = botTokenOf(channel);
    if (!token) continue;
    if (seenTokens.has(token)) {
      skipped.push(channel.id);
      continue;
    }
    seenTokens.add(token);
    picked.push(channel);
  }
  return { picked, skipped };
}

let lastDuplicateWarningKey = '';

export async function pollAllTelegramChannels(
  pool: Pool,
  redis: { publish: (channel: string, message: string) => Promise<unknown> } | undefined,
  opts: { longPollSeconds?: number; webhookBaseUrl?: string } = {},
): Promise<{ channels: number; newMessages: number; errors: number }> {
  const { rows } = await pool.query<TelegramChannelRow>(
    `SELECT id, name, credentials, platform_metadata, account_id, workspace_id,
            NULL::uuid AS created_by, created_at
     FROM channels WHERE platform = 'telegram' AND is_active = true
       AND COALESCE(platform_metadata->>'borrowed', 'false') <> 'true'
     ORDER BY created_at DESC`,
  );
  const { picked, skipped } = selectTelegramPollChannels(rows);
  const skippedKey = skipped.sort().join(',');
  if (skippedKey && skippedKey !== lastDuplicateWarningKey) {
    logger.warn({ skippedChannelIds: skipped }, 'Skipping duplicate Telegram bot connections for the same token');
  }
  lastDuplicateWarningKey = skippedKey;
  // Prefer push webhooks; fall back to long polling only when registration
  // fails (or no public webhook base URL is configured).
  const pollable: TelegramChannelRow[] = [];
  for (const ch of picked) {
    const webhookReady = await ensureTelegramWebhook(pool, ch, opts.webhookBaseUrl).catch(() => false);
    if (!webhookReady) pollable.push(ch);
  }
  // Long-poll remaining channels in parallel so one quiet bot cannot block another.
  const results = await Promise.all(pollable.map(async (ch) => {
    try {
      return await pollTelegramChannel(pool, redis, ch, opts);
    } catch (err) {
      logger.warn({ err, channelId: ch.id }, 'Telegram channel poll failed');
      return null;
    }
  }));
  const newMessages = results.reduce((sum, r) => sum + (r?.newMessages ?? 0), 0);
  const errors = results.filter((r) => r === null).length;
  return { channels: pollable.length, newMessages, errors };
}
