import { Pool, PoolClient } from 'pg';
import type {
  Conversation,
  Message,
  PaginatedResponse,
  ListConversationsParams,
  ListMessagesParams,
  SendMessagePayload,
  UpdateConversationPayload,
} from '../models/conversations';
import { evaluate24hWindow } from './whatsapp';

// Both the shared pool and a request-scoped client (req.db) expose query();
// services accept either so they run on the connection that carries the RLS
// session GUCs (app.workspace_id / app.user_id).
export type Db = Pool | PoolClient;

interface ConversationRow {
  id: string;
  channel_id: string | null;
  channel_name: string | null;
  channel_platform: string | null;
  external_id: string | null;
  subject: string | null;
  status: string;
  priority: string;
  assigned_to: string | null;
  team_id?: string | null;
  team_name?: string | null;
  assigned_to_name: string | null;
  participant_data: Record<string, unknown>;
  last_message_at: string | null;
  last_message_preview: string | null;
  last_message_direction: string | null;
  account_id: string;
  workspace_id: string | null;
  is_archived: boolean;
  is_starred: boolean;
  is_pinned: boolean;
  last_read_at: string | null;
  created_at: string;
  updated_at: string;
}

interface MessageRow {
  id: string;
  conversation_id: string;
  external_id: string | null;
  direction: string;
  body: string | null;
  html_body: string | null;
  metadata: Record<string, unknown>;
  sender_data: Record<string, unknown>;
  delivered_at: string | null;
  read_at: string | null;
  created_at: string;
  is_private: boolean;
}

function mapConversation(row: ConversationRow): Conversation {
  return {
    id: row.id,
    channel_id: row.channel_id,
    channel_name: row.channel_name ?? undefined,
    channel_platform: row.channel_platform ?? undefined,
    external_id: row.external_id,
    subject: row.subject,
    status: row.status as Conversation['status'],
    priority: row.priority as Conversation['priority'],
    assigned_to: row.assigned_to,
    team_id: (row as ConversationRow & { team_id?: string | null }).team_id ?? undefined,
    team_name: (row as ConversationRow & { team_name?: string | null }).team_name ?? undefined,
    assigned_to_name: row.assigned_to_name ?? undefined,
    participant_data: row.participant_data,
    last_message_at: row.last_message_at,
    last_message_preview: row.last_message_preview ?? undefined,
    last_message_direction: row.last_message_direction as Message['direction'] | undefined,
    account_id: row.account_id,
    workspace_id: row.workspace_id,
    is_archived: row.is_archived,
    is_starred: row.is_starred,
    is_pinned: row.is_pinned,
    last_read_at: row.last_read_at,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function mapMessage(row: MessageRow): Message {
  return {
    id: row.id,
    conversation_id: row.conversation_id,
    external_id: row.external_id,
    direction: row.direction as Message['direction'],
    body: row.body,
    html_body: row.html_body,
    metadata: row.metadata,
    sender_data: row.sender_data,
    delivered_at: row.delivered_at,
    read_at: row.read_at,
    created_at: row.created_at,
    is_private: row.is_private ?? false,
  };
}

/** Attach the WhatsApp 24h-window state to WhatsApp conversations so the
 *  composer can show the window and require a template outside it. One
 *  grouped query for the whole page; other platforms get wa_window null. */
async function attachWhatsAppWindows(pg: Db, conversations: Conversation[]): Promise<void> {
  const wa = conversations.filter((c) => c.channel_platform === 'whatsapp');
  if (wa.length === 0) return;
  try {
    const result = await pg.query<{ conversation_id: string; last_inbound_at: string | null }>(
      `SELECT conversation_id, MAX(created_at)::text AS last_inbound_at
       FROM messages WHERE conversation_id = ANY($1) AND direction = 'inbound'
       GROUP BY conversation_id`,
      [wa.map((c) => c.id)],
    );
    const byId = new Map(result.rows.map((r) => [r.conversation_id, r.last_inbound_at]));
    for (const c of wa) {
      const w = evaluate24hWindow(byId.get(c.id) ?? null);
      c.wa_window = {
        within24h: w.within24h,
        lastInboundAt: w.lastInboundAt ? new Date(w.lastInboundAt).toISOString() : null,
        hoursElapsed: w.hoursElapsed,
      };
    }
  } catch { /* window state is advisory; send path still enforces */ }
}

/** Needs-reply triage counts (Mixpost Engagement parity): inbound messages
 *  newer than the last outbound reply, excluding ones an agent marked
 *  no-reply-needed. One grouped query for the page. */
async function attachNeedsReplyCounts(pg: Db, conversations: Conversation[]): Promise<void> {
  const ids = conversations.map((c) => c.id);
  if (ids.length === 0) return;
  try {
    const result = await pg.query<{ conversation_id: string; count: number }>(
      `SELECT m.conversation_id, COUNT(*)::int AS count
       FROM messages m
       JOIN conversations c ON c.id = m.conversation_id
       WHERE m.conversation_id = ANY($1) AND m.direction = 'inbound' AND c.status <> 'resolved'
         AND COALESCE(m.metadata->>'no_reply_needed', 'false') <> 'true'
         AND NOT EXISTS (
           SELECT 1 FROM messages o
           WHERE o.conversation_id = m.conversation_id AND o.direction = 'outbound'
             AND o.is_private = false AND o.created_at >= m.created_at
             AND COALESCE(o.metadata->>'autoReply', 'false') <> 'true'
         )
       GROUP BY m.conversation_id`,
      [ids],
    );
    const byId = new Map(result.rows.map((r) => [r.conversation_id, r.count]));
    for (const c of conversations) c.needs_reply_count = byId.get(c.id) ?? 0;
  } catch { /* advisory counts */ }
}

/** Unread private-note mentions of the current user (direct or via a team
 *  they belong to), newer than the conversation's last_read_at. */
async function attachMentionCounts(pg: Db, conversations: Conversation[], userId?: string | null): Promise<void> {
  if (!userId) return;
  const ids = conversations.map((c) => c.id);
  if (ids.length === 0) return;
  try {
    const result = await pg.query<{ conversation_id: string; count: number }>(
      `SELECT m.conversation_id, COUNT(*)::int AS count
       FROM messages m
       JOIN conversations c ON c.id = m.conversation_id
       WHERE m.conversation_id = ANY($1) AND m.is_private = true
         AND (c.last_read_at IS NULL OR m.created_at > c.last_read_at)
         AND (
           COALESCE(m.metadata->'mentionedUserIds', '[]'::jsonb) @> jsonb_build_array($2::text)
           OR EXISTS (
             SELECT 1 FROM team_members tm
             WHERE tm.user_id = $2::uuid
               AND COALESCE(m.metadata->'mentionedTeamIds', '[]'::jsonb) @> jsonb_build_array(tm.team_id::text)
           )
         )
       GROUP BY m.conversation_id`,
      [ids, userId],
    );
    const byId = new Map(result.rows.map((r) => [r.conversation_id, r.count]));
    for (const c of conversations) c.mention_unread_count = byId.get(c.id) ?? 0;
  } catch { /* advisory counts */ }
}

/** Resolve @Name tokens in a private note body to user/team ids (same
 *  workspace): display names matched case-insensitively, longest first so
 *  "Ada Lovelace" wins over "Ada". Exported for the send route. */
export async function resolveNoteMentions(
  pg: Db,
  accountId: string,
  body: string,
): Promise<{ mentionedUserIds: string[]; mentionedTeamIds: string[] }> {
  const userIds: string[] = [];
  const teamIds: string[] = [];
  try {
    const users = await pg.query<{ id: string; display_name: string }>(
      'SELECT id, display_name FROM users WHERE account_id = $1',
      [accountId],
    );
    const teams = await pg.query<{ id: string; name: string }>(
      `SELECT t.id, t.name FROM teams t
       JOIN accounts a ON a.workspace_id = t.workspace_id
       WHERE a.id = $1`,
      [accountId],
    );
    const lower = body.toLowerCase();
    const byLength = (a: { display_name?: string; name?: string }, b: { display_name?: string; name?: string }) =>
      (b.display_name ?? b.name ?? '').length - (a.display_name ?? a.name ?? '').length;
    for (const u of [...users.rows].sort(byLength)) {
      const name = u.display_name?.trim().toLowerCase();
      if (name && lower.includes(`@${name}`)) userIds.push(u.id);
    }
    for (const tm of [...teams.rows].sort(byLength)) {
      const name = tm.name?.trim().toLowerCase();
      if (name && lower.includes(`@${name}`)) teamIds.push(tm.id);
    }
  } catch { /* mentions are best-effort */ }
  return { mentionedUserIds: userIds, mentionedTeamIds: teamIds };
}

/** Resolve the CRM contact name for known senders (identity match on
 *  channel + source id) and stamp participant_data.contactName so the
 *  queue shows the person's name instead of a raw platform id. */
async function attachContactNames(pg: Db, conversations: Conversation[]): Promise<void> {
  const candidates: Array<{ convoId: string; channelId: string; sourceId: string }> = [];
  for (const c of conversations) {
    if (!c.channel_id) continue;
    const pd = (c.participant_data ?? {}) as Record<string, unknown>;
    const ext = String(c.external_id ?? '');
    const fromExt = ext.split(':').pop() ?? '';
    const sources = [pd.providerId, pd.external_id, pd.externalId, pd.phone, fromExt]
      .map((v) => (typeof v === 'string' ? v.trim() : ''))
      .filter(Boolean);
    for (const s of sources) candidates.push({ convoId: c.id, channelId: c.channel_id, sourceId: s });
  }
  if (candidates.length === 0) return;
  try {
    const pairs = candidates.map((c) => c.sourceId);
    const channels = [...new Set(candidates.map((c) => c.channelId))];
    const result = await pg.query<{ channel_id: string; source_id: string; name: string; avatar_url: string | null }>(
      `SELECT ci.channel_id, ci.source_id, ct.name, ct.avatar_url
       FROM contact_identities ci JOIN contacts ct ON ct.id = ci.contact_id
       WHERE ci.channel_id = ANY($1) AND ci.source_id = ANY($2)`,
      [channels, pairs],
    );
    const byKey = new Map(result.rows.map((r) => [`${r.channel_id}:${r.source_id}`, r]));
    for (const cand of candidates) {
      const row = byKey.get(`${cand.channelId}:${cand.sourceId}`);
      if (!row) continue;
      const convo = conversations.find((c) => c.id === cand.convoId);
      if (convo) {
        const pd = (convo.participant_data ?? {}) as Record<string, unknown>;
        convo.participant_data = {
          ...pd,
          ...(row.name ? { contactName: row.name } : {}),
          // Customer photo from the platform / CRM contact card (queue + thread
          // avatar falls back to initials when absent).
          ...(row.avatar_url ? { contactAvatar: row.avatar_url } : {}),
        };
      }
    }
  } catch { /* advisory names */ }
}

async function attachLabels(pg: Db, conversations: Conversation[]): Promise<void> {
  const ids = conversations.map((c) => c.id);
  if (ids.length === 0) return;
  const result = await pg.query<{ conversation_id: string; id: string; name: string; color: string }>(
    `SELECT cl.conversation_id, l.id, l.name, l.color
     FROM conversation_labels cl
     JOIN labels l ON l.id = cl.label_id
     WHERE cl.conversation_id = ANY($1)
     ORDER BY l.name ASC`,
    [ids],
  );
  const byConvo = new Map<string, NonNullable<Conversation['labels']>>();
  for (const row of result.rows) {
    const list = byConvo.get(row.conversation_id) ?? [];
    list.push({ id: row.id, name: row.name, color: row.color });
    byConvo.set(row.conversation_id, list);
  }
  for (const c of conversations) {
    const labels = byConvo.get(c.id);
    if (labels?.length) c.labels = labels;
  }
}

async function attachUnreadCounts(pg: Db, conversations: Conversation[]): Promise<void> {
  const ids = conversations.map((c) => c.id);
  if (ids.length === 0) return;
  const result = await pg.query<{ conversation_id: string; count: string; last_read_at: string | null }>(
    `SELECT c.id AS conversation_id,
            COUNT(m.id) FILTER (WHERE m.direction = 'inbound'
              AND m.read_at IS NULL
              AND (c.last_read_at IS NULL OR m.created_at > c.last_read_at))::int AS count,
            c.last_read_at
     FROM conversations c
     LEFT JOIN messages m ON m.conversation_id = c.id
     WHERE c.id = ANY($1)
     GROUP BY c.id`,
    [ids],
  );
  const byConvo = new Map(result.rows.map((r) => [r.conversation_id, parseInt(r.count, 10)]));
  for (const c of conversations) {
    c.unread_count = byConvo.get(c.id) ?? 0;
  }
}

/** Total unread inbound customer messages for the Inbox sidebar badge.
 *  Uses the same definition as each conversation row's unread_count. */
export async function countUnreadInbound(
  pg: Db,
  accountId: string,
  workspaceId: string | null,
): Promise<number> {
  const result = await pg.query<{ unread: string }>(
    `SELECT COUNT(m.id)::int AS unread
     FROM messages m
     JOIN conversations c ON c.id = m.conversation_id
     WHERE c.account_id = $1 AND c.workspace_id IS NOT DISTINCT FROM $2::uuid
       AND c.is_archived = false
       AND m.direction = 'inbound'
       AND m.read_at IS NULL
       AND (c.last_read_at IS NULL OR m.created_at > c.last_read_at)
       AND (COALESCE(c.metadata->>'outreach', 'false') <> 'true'
            OR EXISTS (SELECT 1 FROM messages im WHERE im.conversation_id = c.id AND im.direction = 'inbound'))`,
    [accountId, workspaceId],
  );
  return parseInt(result.rows[0]?.unread ?? '0', 10) || 0;
}

/**
 * Mark a conversation as read (FR-2.3 read receipts). Sets last_read_at on the
 * conversation and read_at on inbound messages not yet read, so the unread
 * badge clears and the read-receipt metadata reflects when the agent read it.
 */
export async function markConversationRead(
  pg: Db,
  conversationId: string,
  accountId: string,
  workspaceId: string | null,
): Promise<Conversation | null> {
  const convo = await getConversation(pg, conversationId, accountId, workspaceId);
  if (!convo) return null;

  await pg.query(
    `UPDATE messages SET read_at = NOW()
     WHERE conversation_id::text = $1 AND direction = 'inbound' AND read_at IS NULL`,
    [conversationId],
  );
  await pg.query(
    `UPDATE conversations SET last_read_at = NOW(), updated_at = NOW() WHERE id::text = $1`,
    [conversationId],
  );
  return getConversation(pg, conversationId, accountId, workspaceId);
}

export async function listConversations(
  pg: Db,
  accountId: string,
  workspaceId: string | null,
  params: ListConversationsParams = {},
  userId?: string | null,
): Promise<PaginatedResponse<Conversation>> {
  const { status, priority, assigned_to, channel_id, search, date_from, date_to, archived, starred, label, limit = 50, offset = 0 } = params;
  // IS NOT DISTINCT FROM: a user whose auth workspace is NULL (account-level
// session, e.g. pre-workspace OAuth accounts) must see workspace-NULL
// (account-level) conversations — plain `= NULL` never matches.
const conditions: string[] = [
    'c.account_id = $1',
    'c.workspace_id IS NOT DISTINCT FROM $2::uuid',
    // Campaign/outreach conversations stay out of the inbox until the
    // recipient replies (first inbound message) — bulk sends never bury
    // real conversations.
    "(COALESCE(c.metadata->>'outreach', 'false') <> 'true' OR EXISTS (SELECT 1 FROM messages im WHERE im.conversation_id = c.id AND im.direction = 'inbound'))",
  ];
  const values: unknown[] = [accountId, workspaceId];
  let paramIndex = 3;

  if (status) {
    // Widen to string[] so the UI-only sentinels (unassigned/assigned-me) can
    // be expressed alongside real DB statuses in the same multi-select union.
    const statuses = (Array.isArray(status) ? status : [status]) as string[];
    const real = statuses.filter((s) => s !== 'unassigned' && s !== 'assigned-me');
    const ors: string[] = [];
    if (real.length) {
      ors.push(`c.status = ANY($${paramIndex++})`);
      values.push(real);
    }
    if (statuses.includes('unassigned')) {
      ors.push('c.assigned_to IS NULL');
    }
    if (statuses.includes('assigned-me')) {
      if (assigned_to) {
        // Compare as text: a malformed id matches nothing instead of 500ing.
        ors.push(`c.assigned_to::text = $${paramIndex++}`);
        values.push(assigned_to);
      } else {
        ors.push('FALSE');
      }
    }
    if (ors.length) {
      conditions.push(`(${ors.join(' OR ')})`);
    }
  }
  if (priority) {
    conditions.push(`c.priority = $${paramIndex++}`);
    values.push(priority);
  }
  if (assigned_to) {
    // Compare as text so a non-UUID filter value matches nothing (200 + [])
    // instead of raising a Postgres invalid-uuid error (500).
    conditions.push(`c.assigned_to::text = $${paramIndex++}`);
    values.push(assigned_to);
  }
  if (channel_id) {
    const channels = Array.isArray(channel_id) ? channel_id : [channel_id];
    conditions.push(`c.channel_id::text = ANY($${paramIndex++})`);
    values.push(channels);
  }
  if (search) {
    conditions.push(`c.search_vector @@ websearch_to_tsquery('english', $${paramIndex})`);
    values.push(search);
    paramIndex++;
  }
  if (date_from) {
    conditions.push(`c.last_message_at >= $${paramIndex++}`);
    values.push(date_from);
  }
  if (date_to) {
    conditions.push(`c.last_message_at <= $${paramIndex++}`);
    values.push(date_to);
  }
  if (archived !== undefined) {
    conditions.push(`c.is_archived = $${paramIndex++}`);
    values.push(archived);
  }
  if (starred !== undefined) {
    conditions.push(`c.is_starred = $${paramIndex++}`);
    values.push(starred);
  }
  if (label) {
    const labelIds = (Array.isArray(label) ? label : [label]).filter(Boolean);
    if (labelIds.length) {
      conditions.push(`EXISTS (SELECT 1 FROM conversation_labels cl WHERE cl.conversation_id = c.id AND cl.label_id::text = ANY($${paramIndex++}))`);
      values.push(labelIds);
    }
  }

  const whereClause = conditions.join(' AND ');

  const countResult = await pg.query<{ total: string }>(
    `SELECT COUNT(*)::int AS total FROM conversations c WHERE ${whereClause}`,
    values,
  );
  const total = parseInt(countResult.rows[0]?.total ?? '0', 10);

  const queryValues = [...values];

  // Pinned conversations float to the top (Chatwoot pin-to-top parity).
  let orderClause = 'c.is_pinned DESC, c.last_message_at DESC NULLS LAST, c.created_at DESC';
  if (search) {
    orderClause = `ts_rank(c.search_vector, websearch_to_tsquery('english', $${queryValues.length + 1})) DESC, ` + orderClause;
    queryValues.push(search);
  }
  queryValues.push(limit, offset);

  const result = await pg.query<ConversationRow>(
    `SELECT c.*,
            ch.name AS channel_name, ch.platform AS channel_platform,
            u.display_name AS assigned_to_name, tm.name AS team_name,
            lm.body AS last_message_preview,
            lm.direction AS last_message_direction
     FROM conversations c
     LEFT JOIN channels ch ON ch.id = c.channel_id
     LEFT JOIN users u ON u.id = c.assigned_to
     LEFT JOIN teams tm ON tm.id = c.team_id
     LEFT JOIN LATERAL (
       SELECT m.body, m.direction
       FROM messages m
       WHERE m.conversation_id = c.id
       ORDER BY m.created_at DESC
       LIMIT 1
     ) lm ON true
     WHERE ${whereClause}
     ORDER BY ${orderClause}
     LIMIT $${queryValues.length - 1} OFFSET $${queryValues.length}`,
    queryValues,
  );

  const conversations = result.rows.map(mapConversation);
  await attachLabels(pg, conversations);
  await attachUnreadCounts(pg, conversations);
  await attachWhatsAppWindows(pg, conversations);
  await attachNeedsReplyCounts(pg, conversations);
  await attachMentionCounts(pg, conversations, userId);
  await attachContactNames(pg, conversations);

  return {
    data: conversations,
    total,
    limit,
    offset,
  };
}

export async function getConversation(
  pg: Db,
  id: string,
  accountId: string,
  workspaceId: string | null,
  userId?: string | null,
): Promise<Conversation | null> {
  const result = await pg.query<ConversationRow>(
    `SELECT c.*,
            ch.name AS channel_name, ch.platform AS channel_platform,
            u.display_name AS assigned_to_name, tm.name AS team_name,
            lm.body AS last_message_preview,
            lm.direction AS last_message_direction
     FROM conversations c
     LEFT JOIN channels ch ON ch.id = c.channel_id
     LEFT JOIN users u ON u.id = c.assigned_to
     LEFT JOIN teams tm ON tm.id = c.team_id
     LEFT JOIN LATERAL (
       SELECT m.body, m.direction
       FROM messages m
       WHERE m.conversation_id = c.id
       ORDER BY m.created_at DESC
       LIMIT 1
     ) lm ON true
     WHERE c.id::text = $1 AND c.account_id = $2 AND c.workspace_id IS NOT DISTINCT FROM $3::uuid`,
    [id, accountId, workspaceId],
  );

  if (result.rows.length === 0) return null;
  const conversation = mapConversation(result.rows[0]);
  await attachLabels(pg, [conversation]);
  await attachUnreadCounts(pg, [conversation]);
  await attachWhatsAppWindows(pg, [conversation]);
  await attachNeedsReplyCounts(pg, [conversation]);
  await attachMentionCounts(pg, [conversation], userId);
  await attachContactNames(pg, [conversation]);
  return conversation;
}

export async function getMessages(
  pg: Db,
  conversationId: string,
  accountId: string,
  workspaceId: string | null,
  params: ListMessagesParams = {},
): Promise<PaginatedResponse<Message>> {
  const { before, limit = 50 } = params;
  const conditions: string[] = [
    'm.conversation_id::text = $1',
    'c.account_id = $2',
    'c.workspace_id IS NOT DISTINCT FROM $3::uuid',
  ];
  const values: unknown[] = [conversationId, accountId, workspaceId];
  let paramIndex = 4;

  if (before) {
    conditions.push(`m.created_at < $${paramIndex++}`);
    values.push(before);
  }

  const whereClause = conditions.join(' AND ');

  const countResult = await pg.query<{ total: string }>(
    `SELECT COUNT(*)::int AS total
     FROM messages m
     JOIN conversations c ON c.id = m.conversation_id
     WHERE ${whereClause}`,
    values,
  );
  const total = parseInt(countResult.rows[0]?.total ?? '0', 10);

  values.push(limit);
  const result = await pg.query<MessageRow>(
    `SELECT m.*
     FROM messages m
     JOIN conversations c ON c.id = m.conversation_id
     WHERE ${whereClause}
     ORDER BY m.created_at DESC
     LIMIT $${paramIndex++}`,
    values,
  );

  return {
    data: result.rows.reverse().map(mapMessage),
    total,
    limit,
    offset: 0,
  };
}

export async function sendMessage(
  pg: Db,
  conversationId: string,
  accountId: string,
  workspaceId: string | null,
  payload: SendMessagePayload,
  userId: string,
): Promise<Message> {
  const convoCheck = await pg.query<{ id: string }>(
    'SELECT id FROM conversations WHERE id::text = $1 AND account_id = $2 AND workspace_id IS NOT DISTINCT FROM $3::uuid',
    [conversationId, accountId, workspaceId],
  );
  if (convoCheck.rows.length === 0) {
    throw new Error('Conversation not found');
  }

  const senderData = await pg.query<{ display_name: string; email: string }>(
    'SELECT display_name, email FROM users WHERE id = $1',
    [userId],
  );
  const sender = senderData.rows[0] ?? { display_name: 'Agent', email: '' };

  const result = await pg.query<MessageRow>(
    `INSERT INTO messages (conversation_id, direction, body, html_body, sender_data, workspace_id, is_private, metadata)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING *`,
    [
      conversationId,
      payload.direction ?? 'outbound',
      payload.body,
      payload.html_body ?? null,
      JSON.stringify({ name: sender.display_name, email: sender.email }),
      workspaceId,
      payload.isPrivate ?? false,
      // Attachments (Chatwoot parity): stored with the message as data URLs;
      // read back by mapMessage.metadata.attachments. Private-note mentions
      // ride along for queue badges / the Mentions inbox.
      JSON.stringify({
        ...(payload.attachments?.length ? { attachments: payload.attachments } : {}),
        ...(payload.mentionedUserIds?.length ? { mentionedUserIds: payload.mentionedUserIds } : {}),
        ...(payload.mentionedTeamIds?.length ? { mentionedTeamIds: payload.mentionedTeamIds } : {}),
        ...(payload.replyTo ? { replyTo: payload.replyTo } : {}),
      }),
    ],
  );

  await pg.query(
    `UPDATE conversations
     SET last_message_at = NOW(), updated_at = NOW()
     WHERE id::text = $1`,
    [conversationId],
  );

  return mapMessage(result.rows[0]);
}

export async function updateConversation(
  pg: Db,
  id: string,
  accountId: string,
  workspaceId: string | null,
  payload: UpdateConversationPayload,
): Promise<Conversation | null> {
  const sets: string[] = ['updated_at = NOW()'];
  const values: unknown[] = [id, accountId, workspaceId];
  let paramIndex = 4;

  if (payload.status !== undefined) {
    sets.push(`status = $${paramIndex++}`);
    values.push(payload.status);
  }
  if (payload.priority !== undefined) {
    sets.push(`priority = $${paramIndex++}`);
    values.push(payload.priority);
  }
  if (payload.assigned_to !== undefined) {
    sets.push(`assigned_to = $${paramIndex++}`);
    values.push(payload.assigned_to);
  }
  if (payload.team_id !== undefined) {
    sets.push(`team_id = $${paramIndex++}`);
    values.push(payload.team_id);
  }
  if (payload.is_archived !== undefined) {
    sets.push(`is_archived = $${paramIndex++}`);
    values.push(payload.is_archived);
  }
  if (payload.is_starred !== undefined) {
    sets.push(`is_starred = $${paramIndex++}`);
    values.push(payload.is_starred);
  }
  if (payload.is_pinned !== undefined) {
    sets.push(`is_pinned = $${paramIndex++}`);
    values.push(payload.is_pinned);
  }

  if (sets.length === 1) {
    const existing = await getConversation(pg, id, accountId, workspaceId);
    return existing;
  }

  const result = await pg.query<ConversationRow>(
    `UPDATE conversations
     SET ${sets.join(', ')}
     WHERE id::text = $1 AND account_id = $2 AND workspace_id IS NOT DISTINCT FROM $3::uuid
     RETURNING *`,
    values,
  );

  if (result.rows.length === 0) return null;

  const updated = result.rows[0];
  const enriched = await getConversation(pg, updated.id, accountId, workspaceId);
  return enriched;
}

export async function seedConversationIfEmpty(
  pg: Db,
  accountId: string,
  workspaceId: string | null,
  userId: string,
): Promise<void> {
  const existing = await pg.query<{ count: string }>(
    'SELECT COUNT(*)::int AS count FROM conversations WHERE account_id = $1 AND workspace_id IS NOT DISTINCT FROM $2::uuid',
    [accountId, workspaceId],
  );
  if (parseInt(existing.rows[0]?.count ?? '0', 10) > 0) return;

  const channelResult = await pg.query<{ id: string }>(
    `INSERT INTO channels (name, platform, platform_metadata, account_id, workspace_id)
     VALUES ('Demo WhatsApp', 'whatsapp', '{"phone": "+2348000000000"}'::jsonb, $1, $2)
     ON CONFLICT DO NOTHING
     RETURNING id`,
    [accountId, workspaceId],
  );
  let channelId = channelResult.rows[0]?.id;
  if (!channelId) {
    const ch = await pg.query<{ id: string }>(
      "SELECT id FROM channels WHERE name = 'Demo WhatsApp' LIMIT 1",
    );
    channelId = ch.rows[0]?.id;
    if (!channelId) return;
  }

  const participants = [
    {
      id: 'cus_001', name: 'Alice Johnson',
      lastMessage: 'Hi, I need help with my recent order — the tracking number seems incorrect.',
      time: '-5m', direction: 'inbound',
    },
    {
      id: 'cus_002', name: 'Bob Williams',
      lastMessage: 'When will the Business plan invoice be generated this month?',
      time: '-1h', direction: 'inbound',
    },
    {
      id: 'cus_003', name: 'Carol Mbeki',
      lastMessage: 'Thanks for the quick response! Everything is working perfectly now.',
      time: '-3h', direction: 'inbound',
    },
  ];

  for (const p of participants) {
    const convo = await pg.query<{ id: string }>(
      `INSERT INTO conversations (channel_id, subject, status, priority, assigned_to, participant_data, last_message_at, account_id, workspace_id)
       VALUES ($1, $2, 'open', 'normal', $3, $4, NOW() - $5::interval, $6, $7)
       RETURNING id`,
      [channelId, `Chat with ${p.name}`, userId, JSON.stringify({ name: p.name, external_id: p.id }), p.time, accountId, workspaceId],
    );

    await pg.query(
      `INSERT INTO messages (conversation_id, direction, body, sender_data, workspace_id)
       VALUES ($1, $2, $3, $4, $5)`,
      [convo.rows[0].id, p.direction, p.lastMessage, JSON.stringify({ name: p.name }), workspaceId],
    );
  }
}