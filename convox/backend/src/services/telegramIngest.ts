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
import type { Pool, PoolClient } from 'pg';
import { logger } from '../config/logger';
import { decryptCredentials } from '../utils/crypto';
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
interface TgMessage {
  message_id: number;
  date: number;
  text?: string;
  caption?: string;
  chat: { id: number; type?: string };
  from?: TgUser;
}
interface TgUpdate {
  update_id: number;
  message?: TgMessage;
}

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

async function ingestUpdate(client: PoolClient, channel: TelegramChannelRow, update: TgUpdate): Promise<boolean> {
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
  const inserted = await client.query<{ id: string }>(
    `INSERT INTO messages (
       conversation_id, external_id, direction, body, metadata, sender_data, workspace_id, created_at, delivered_at
     ) VALUES ($1, $2, 'inbound', $3, $4, $5, $6, $7, $7)
     RETURNING id`,
    [
      conversationId,
      messageExternalId,
      text,
      JSON.stringify({ telegram: { chatId, messageId: msg.message_id, username: from?.username ?? null } }),
      JSON.stringify({ name, type: 'contact' }),
      channel.workspace_id,
      createdAt,
    ],
  );
  await client.query(
    'UPDATE conversations SET last_message_at = $2, updated_at = NOW() WHERE id = $1',
    [conversationId, createdAt],
  );
  void evaluateAutomation(client as unknown as Pool, {
    conversationId, accountId: channel.account_id, workspaceId: channel.workspace_id,
    channelId: channel.id, body: text,
  }).catch(() => undefined);
  void notifyNewInboundMessage(client as unknown as Pool, { conversationId, accountId: channel.account_id, workspaceId: channel.workspace_id, senderName: name, snippet: text }).catch(() => undefined);
  void maybeAutoReply(client as unknown as Pool, undefined, { conversationId, accountId: channel.account_id, workspaceId: channel.workspace_id, channelId: channel.id }).catch(() => undefined);
  return inserted.rows.length > 0;
}

export async function pollTelegramChannel(
  pool: Pool,
  redis: { publish: (channel: string, message: string) => Promise<unknown> } | undefined,
  channel: TelegramChannelRow,
): Promise<{ newMessages: number }> {
  const token = botTokenOf(channel);
  if (!token) return { newMessages: 0 };
  const offset = Number(channel.platform_metadata?.telegramOffset ?? 0) || 0;
  const url = `https://api.telegram.org/bot${token}/getUpdates?timeout=0&limit=100${offset ? `&offset=${offset}` : ''}`;
  const res = await fetch(url).catch(() => null);
  if (!res || !res.ok) return { newMessages: 0 };
  const body = (await res.json().catch(() => null)) as { ok?: boolean; result?: TgUpdate[] } | null;
  const updates = body?.result ?? [];
  if (!body?.ok || updates.length === 0) return { newMessages: 0 };

  let newMessages = 0;
  let maxUpdateId = offset;
  await withChannelSession(pool, channel, async (client) => {
    for (const update of updates) {
      maxUpdateId = Math.max(maxUpdateId, update.update_id);
      try {
        const inserted = await ingestUpdate(client, channel, update);
        if (inserted) newMessages += 1;
      } catch (err) {
        logger.warn({ err, channelId: channel.id, updateId: update.update_id }, 'Telegram update ingest failed');
      }
    }
  });

  if (maxUpdateId > offset) {
    const meta = { ...(channel.platform_metadata ?? {}), telegramOffset: maxUpdateId + 1 };
    await pool.query('UPDATE channels SET platform_metadata = $2 WHERE id = $1', [channel.id, JSON.stringify(meta)]);
    if (redis && newMessages > 0) {
      await redis.publish(`account:${channel.account_id}:updates`, JSON.stringify({ type: 'telegram_poll', channelId: channel.id, newMessages })).catch(() => {});
    }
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

export async function pollAllTelegramChannels(pool: Pool, redis: { publish: (channel: string, message: string) => Promise<unknown> } | undefined): Promise<{ channels: number; newMessages: number }> {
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
  let newMessages = 0;
  for (const ch of picked) {
    try {
      const r = await pollTelegramChannel(pool, redis, ch);
      newMessages += r.newMessages;
    } catch (err) {
      logger.warn({ err, channelId: ch.id }, 'Telegram channel poll failed');
    }
  }
  return { channels: picked.length, newMessages };
}
