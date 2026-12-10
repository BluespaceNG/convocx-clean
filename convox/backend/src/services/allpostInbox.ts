import type { Pool, PoolClient } from 'pg';
import { logger } from '../config/logger';
import type { MixpostQueryFn } from './allpost';

/**
 * M2 inbound bridge — borrowed AllPost channels (CON-921).
 *
 * Borrowed rows link by `platform_metadata.mixpostAccountUuid` and previously
 * only queued outbound (202). This poller closes the inbound half: it reads
 * Mixpost's own inbox tables through the read-only `convox_sso_ro` login and
 * upserts rows into native conversations/messages, then publishes the same
 * Redis events agent sends use so the fixed /ws socket pushes them live.
 *
 * Discipline (same as the email poller): per-channel try/catch, never throws
 * the batch; idempotent external_ids; per-channel cursor in
 * `platform_metadata.bridgeLastSyncAt` so restarts resume, not replay.
 */

export interface BorrowedChannelRow {
  id: string;
  name: string;
  platform: string;
  account_id: string;
  workspace_id: string | null;
  platform_metadata: Record<string, unknown>;
}

export interface BorrowedInboxResult {
  channelId: string;
  channelName: string;
  provider: string;
  newConversations: number;
  newMessages: number;
  cursor: string;
  error?: string;
}

interface MixpostInboxRow {
  msg_uuid: string;
  msg_body: string | null;
  msg_direction: number;
  msg_created: string;
  conv_uuid: string;
  conv_provider_conversation_id: string;
  author_name: string | null;
  author_handle: string | null;
  author_avatar: string | null;
}

const PROVIDER_LABELS: Record<string, string> = {
  facebook: 'Facebook',
  facebook_page: 'Facebook',
  facebook_group: 'Facebook group',
  instagram: 'Instagram',
  instagram_standalone: 'Instagram',
  threads: 'Threads',
  tiktok: 'TikTok',
  linkedin: 'LinkedIn',
  linkedin_page: 'LinkedIn',
  bluesky: 'Bluesky',
  mastodon: 'Mastodon',
  twitter: 'X',
  pinterest: 'Pinterest',
  gbp: 'Google Business',
};

export function providerLabel(provider: string): string {
  return PROVIDER_LABELS[provider] ?? provider;
}

function toCursorDate(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string' && value) {
    const d = new Date(value.replace(' ', 'T'));
    if (!Number.isNaN(d.getTime())) return d.toISOString();
    return value;
  }
  return new Date(0).toISOString();
}

function toMysqlDatetime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '2020-01-01 00:00:00';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
}

async function withBorrowedSession<T>(
  pool: Pool,
  channel: BorrowedChannelRow,
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('SELECT set_config($1, $2, false)', ['app.workspace_id', channel.workspace_id]);
    const member = channel.workspace_id
      ? await client.query<{ id: string }>(
          `SELECT wm.user_id AS id FROM workspace_members wm
            WHERE wm.workspace_id = $1 AND wm.status = 'active'
            ORDER BY wm.joined_at ASC NULLS LAST LIMIT 1`,
          [channel.workspace_id],
        )
      : { rows: [] as Array<{ id: string }> };
    await client.query('SELECT set_config($1, $2, false)', ['app.user_id', member.rows[0]?.id ?? null]);
    return await fn(client);
  } finally {
    await client.query("SELECT set_config('app.workspace_id', NULL, false)").catch(() => {});
    await client.query("SELECT set_config('app.user_id', NULL, false)").catch(() => {});
    client.release();
  }
}

async function findOrCreateConversation(
  pg: { query: Pool['query'] },
  channel: BorrowedChannelRow,
  row: MixpostInboxRow,
): Promise<{ id: string; created: boolean }> {
  const externalId = `mixpost:${row.conv_uuid}`;
  const existing = await pg.query<{ id: string }>(
    'SELECT id FROM conversations WHERE channel_id = $1 AND external_id = $2 LIMIT 1',
    [channel.id, externalId],
  );
  if (existing.rows[0]) return { id: existing.rows[0].id, created: false };

  const author = row.author_name || row.author_handle || channel.name;
  const subject = `${providerLabel(channel.platform === 'facebook' ? 'facebook_page' : channel.platform)} — ${author}`.slice(0, 500);
  const created = await pg.query<{ id: string }>(
    `INSERT INTO conversations (
       channel_id, external_id, subject, status, priority,
       participant_data, last_message_at, account_id, workspace_id
     ) VALUES ($1, $2, $3, 'open', 'normal', $4, NOW(), $5, $6)
     RETURNING id`,
    [
      channel.id,
      externalId,
      subject,
      JSON.stringify({
        name: author,
        handle: row.author_handle,
        avatar: row.author_avatar,
        provider: row.conv_uuid ? channel.platform : channel.platform,
        mixpostConversationUuid: row.conv_uuid,
      }),
      channel.account_id,
      channel.workspace_id,
    ],
  );
  return { id: created.rows[0].id, created: true };
}

async function insertMessageIfNew(
  pg: { query: Pool['query'] },
  conversationId: string,
  channel: BorrowedChannelRow,
  row: MixpostInboxRow,
  redis?: { publish: (channel: string, message: string) => Promise<unknown> },
): Promise<boolean> {
  const externalId = `mixpost:${row.msg_uuid}`;
  const existing = await pg.query<{ id: string }>(
    'SELECT id FROM messages WHERE conversation_id = $1 AND external_id = $2 LIMIT 1',
    [conversationId, externalId],
  );
  if (existing.rows[0]) return false;

  const direction = row.msg_direction === 1 ? 'outbound' : 'inbound';
  const body = row.msg_body ?? '';
  const createdAt = toCursorDate(row.msg_created);
  const senderName = row.author_name || row.author_handle || channel.name;
  const inserted = await pg.query<{ id: string; created_at: string }>(
    `INSERT INTO messages (
       conversation_id, external_id, direction, body, html_body,
       metadata, sender_data, workspace_id, created_at, delivered_at
     ) VALUES ($1, $2, $3, $4, NULL, $5, $6, $7, $8, $8)
     RETURNING id, created_at`,
    [
      conversationId,
      externalId,
      direction,
      body,
      JSON.stringify({
        allpost: {
          provider: channel.platform,
          conversationUuid: row.conv_uuid,
          messageUuid: row.msg_uuid,
          mixpostDirection: row.msg_direction,
        },
      }),
      JSON.stringify({ name: senderName, handle: row.author_handle, avatar: row.author_avatar, type: direction === 'inbound' ? 'contact' : 'agent' }),
      channel.workspace_id,
      createdAt,
    ],
  );
  const messageId = inserted.rows[0].id;

  await pg.query(
    `UPDATE conversations SET last_message_at = $2, last_message_preview = $3, updated_at = NOW()
     WHERE id = $1`,
    [conversationId, createdAt, body.slice(0, 120)],
  );

  if (redis) {
    const msgEvent = JSON.stringify({
      type: 'new_message',
      message: {
        id: messageId,
        conversation_id: conversationId,
        direction,
        body,
        sender_data: { name: senderName },
        created_at: createdAt,
      },
    });
    const convoEvent = JSON.stringify({
      type: 'conversation_updated',
      conversation: { id: conversationId, last_message_preview: body.slice(0, 120), last_message_at: createdAt },
    });
    await Promise.all([
      redis.publish(`conversation:${conversationId}:messages`, msgEvent),
      redis.publish(`conversation:${conversationId}:updates`, convoEvent),
      redis.publish(`account:${channel.account_id}:updates`, convoEvent),
    ].map((p) => Promise.resolve(p).catch((e) => logger.error({ err: e }, 'Borrowed inbox Redis publish failed'))));
  }
  return true;
}

/**
 * Sync inbound for every active borrowed channel. Never throws the batch —
 * per-channel failures are returned as error results (email-poller parity).
 */
export async function syncBorrowedInbox(
  pg: Pool,
  queryMixpost: MixpostQueryFn,
  opts: {
    redis?: { publish: (channel: string, message: string) => Promise<unknown> };
    limitPerChannel?: number;
  } = {},
): Promise<BorrowedInboxResult[]> {
  const limit = opts.limitPerChannel ?? 200;
  const { rows: channels } = await pg.query<BorrowedChannelRow>(
    `SELECT id, name, platform, account_id, workspace_id, platform_metadata
     FROM channels
     WHERE is_active = true
       AND platform_metadata->>'borrowed' = 'true'
       AND platform_metadata->>'mixpostAccountUuid' IS NOT NULL`,
  );
  const results: BorrowedInboxResult[] = [];

  for (const channel of channels) {
    const meta = (channel.platform_metadata ?? {}) as Record<string, unknown>;
    const mixpostUuid = String(meta.mixpostAccountUuid ?? '');
    const cursorIso =
      typeof meta.bridgeLastSyncAt === 'string' && meta.bridgeLastSyncAt
        ? meta.bridgeLastSyncAt
        : new Date('2020-01-01T00:00:00Z').toISOString();
    try {
      const accounts = await queryMixpost('SELECT id FROM mixpost_accounts WHERE uuid = ? LIMIT 1', [mixpostUuid]);
      const mixpostAccountId = accounts[0]?.id;
      if (mixpostAccountId === undefined || mixpostAccountId === null) {
        throw new Error(`Mixpost account ${mixpostUuid} no longer exists`);
      }

      const rows = (await queryMixpost(
        `SELECT m.uuid AS msg_uuid, m.body AS msg_body, m.direction AS msg_direction,
                COALESCE(m.platform_created_at, m.created_at) AS msg_created,
                c.uuid AS conv_uuid, c.provider_conversation_id AS conv_provider_conversation_id,
                a.name AS author_name, a.handle AS author_handle, a.avatar_url AS author_avatar
         FROM mixpost_inbox_messages m
         JOIN mixpost_inbox_conversations c ON c.id = m.conversation_id
         LEFT JOIN mixpost_inbox_authors a ON a.id = m.author_id
         WHERE m.account_id = ?
           AND COALESCE(m.platform_created_at, m.created_at) > ?
         ORDER BY COALESCE(m.platform_created_at, m.created_at) ASC
         LIMIT ${Number.isSafeInteger(limit) && limit > 0 ? Math.min(limit, 500) : 200}`,
        [mixpostAccountId, toMysqlDatetime(cursorIso)],
      )) as unknown as MixpostInboxRow[];

      let newConversations = 0;
      let newMessages = 0;
      let maxSeen = cursorIso;
      await withBorrowedSession(pg, channel, async (client) => {
        for (const row of rows) {
          const convo = await findOrCreateConversation(client, channel, row);
          if (convo.created) newConversations += 1;
          if (await insertMessageIfNew(client, convo.id, channel, row, opts.redis)) newMessages += 1;
          const seen = toCursorDate(row.msg_created);
          if (seen > maxSeen) maxSeen = seen;
        }
        if (rows.length > 0) {
          await client.query(
            `UPDATE channels SET platform_metadata = COALESCE(platform_metadata, '{}'::jsonb) || $2::jsonb, updated_at = NOW()
             WHERE id = $1`,
            [channel.id, JSON.stringify({ bridgeLastSyncAt: maxSeen })],
          );
        }
      });
      results.push({
        channelId: channel.id,
        channelName: channel.name,
        provider: channel.platform,
        newConversations,
        newMessages,
        cursor: maxSeen,
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      logger.error({ err, channelId: channel.id }, 'Borrowed inbox sync failed for channel');
      results.push({
        channelId: channel.id,
        channelName: channel.name,
        provider: channel.platform,
        newConversations: 0,
        newMessages: 0,
        cursor: cursorIso,
        error: message,
      });
    }
  }
  return results;
}
