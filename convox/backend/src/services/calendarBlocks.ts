/**
 * Growth Phase 3C — calendar blocks (global/workspace or per-agent leave).
 *
 * Blocks are inclusive of any overlapping time: booking availability removes
 * slots that overlap a block (global blocks apply to every agent; agent blocks
 * apply only to that agent). Active blocks with auto_reply_enabled drive the
 * out-of-office email responder.
 */
import type { Db } from './conversations';
import { logger } from '../config/logger';
import { isActiveWorkspaceUser } from './workspaceUsers';
import { isValidTimezone, normalizeTimezone } from './outreachSchedule';

export interface CalendarBlockRow {
  id: string;
  account_id: string;
  workspace_id: string | null;
  user_id: string | null;
  title: string;
  kind: string;
  start_at: string;
  end_at: string;
  timezone: string;
  notes: string | null;
  auto_reply_enabled: boolean;
  auto_reply_message: string | null;
  backup_user_id: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  user_name?: string | null;
  backup_user_name?: string | null;
}

export class CalendarBlockError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'CalendarBlockError';
    this.status = status;
    this.code = code;
  }
}

const KINDS = new Set(['leave', 'holiday', 'blocked', 'training']);

function parseDate(value: unknown): Date | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

async function logBlockActivity(
  pg: Db,
  opts: { accountId: string; workspaceId: string | null; actorUserId: string; type: string; detail: string; metadata?: Record<string, unknown> },
): Promise<void> {
  try {
    await pg.query(
      `INSERT INTO outreach_activities (account_id, workspace_id, actor_user_id, type, detail, metadata)
       VALUES ($1, $2, $3::uuid, $4, $5, $6::jsonb)`,
      [opts.accountId, opts.workspaceId, opts.actorUserId, opts.type, opts.detail.slice(0, 500), JSON.stringify(opts.metadata ?? {})],
    );
  } catch (err) {
    logger.warn({ err, type: opts.type }, 'Calendar block activity log failed');
  }
}

export async function listCalendarBlocks(
  pg: Db,
  opts: { accountId: string; workspaceId: string | null; from?: Date | null; to?: Date | null },
): Promise<CalendarBlockRow[]> {
  const { rows } = await pg.query<CalendarBlockRow>(
    `SELECT b.*, u.display_name AS user_name, bu.display_name AS backup_user_name
     FROM outreach_calendar_blocks b
     LEFT JOIN users u ON u.id = b.user_id
     LEFT JOIN users bu ON bu.id = b.backup_user_id
     WHERE b.account_id = $1 AND b.workspace_id IS NOT DISTINCT FROM $2::uuid
       AND ($3::timestamptz IS NULL OR b.end_at > $3::timestamptz)
       AND ($4::timestamptz IS NULL OR b.start_at < $4::timestamptz)
     ORDER BY b.start_at ASC, b.created_at ASC
     LIMIT 300`,
    [opts.accountId, opts.workspaceId, opts.from ?? null, opts.to ?? null],
  );
  return rows;
}

export async function createCalendarBlock(
  pg: Db,
  opts: {
    accountId: string; workspaceId: string | null; actorUserId: string;
    input: {
      userId?: string | null; title: string; kind?: string;
      startAt: string; endAt: string; timezone?: string;
      notes?: string | null; autoReplyEnabled?: boolean;
      autoReplyMessage?: string | null; backupUserId?: string | null;
    };
  },
): Promise<CalendarBlockRow> {
  const start = parseDate(opts.input.startAt);
  const end = parseDate(opts.input.endAt);
  if (!start || !end) throw new CalendarBlockError(422, 'BLOCK_INVALID_TIME', 'Enter valid start and end date/time.');
  if (end.getTime() <= start.getTime()) throw new CalendarBlockError(422, 'BLOCK_INVALID_RANGE', 'Block end must be after start.');
  if (end.getTime() - start.getTime() > 366 * 86_400_000) {
    throw new CalendarBlockError(422, 'BLOCK_TOO_LONG', 'A calendar block can span at most 366 days.');
  }
  const title = opts.input.title?.trim().slice(0, 255) || '';
  if (!title) throw new CalendarBlockError(422, 'BLOCK_TITLE_REQUIRED', 'Give this block a title (e.g. Annual leave).');
  const kind = opts.input.kind && KINDS.has(opts.input.kind) ? opts.input.kind : 'blocked';
  const timezone = isValidTimezone(opts.input.timezone)
    ? normalizeTimezone(opts.input.timezone)
    : normalizeTimezone(Intl.DateTimeFormat().resolvedOptions().timeZone);
  const targetUserId = opts.input.userId || null;
  if (targetUserId && !(await isActiveWorkspaceUser(pg, opts.accountId, opts.workspaceId, targetUserId))) {
    throw new CalendarBlockError(422, 'BLOCK_USER_INVALID', 'Choose an active team member for this block.');
  }
  const backupUserId = opts.input.backupUserId || null;
  if (backupUserId && !(await isActiveWorkspaceUser(pg, opts.accountId, opts.workspaceId, backupUserId))) {
    throw new CalendarBlockError(422, 'BLOCK_BACKUP_INVALID', 'Choose an active team member as backup.');
  }
  const autoReplyEnabled = opts.input.autoReplyEnabled === true;
  const { rows } = await pg.query<CalendarBlockRow>(
    `INSERT INTO outreach_calendar_blocks (
       account_id, workspace_id, user_id, title, kind, start_at, end_at, timezone,
       notes, auto_reply_enabled, auto_reply_message, backup_user_id, created_by
     ) VALUES ($1, $2, $3::uuid, $4, $5, $6, $7, $8, $9, $10, $11, $12::uuid, $13::uuid)
     RETURNING *`,
    [
      opts.accountId, opts.workspaceId, targetUserId, title, kind, start, end, timezone,
      opts.input.notes?.trim().slice(0, 2000) || null, autoReplyEnabled,
      opts.input.autoReplyMessage?.trim().slice(0, 3000) || null, backupUserId, opts.actorUserId,
    ],
  );
  await logBlockActivity(pg, {
    accountId: opts.accountId, workspaceId: opts.workspaceId, actorUserId: opts.actorUserId,
    type: 'calendar_block.created',
    detail: `Blocked ${targetUserId ? 'agent calendar' : 'workspace calendar globally'}: ${title} · ${start.toISOString()} – ${end.toISOString()}${autoReplyEnabled ? ' · OOO auto-reply on' : ''}`,
    metadata: { blockId: rows[0].id, userId: targetUserId, kind, autoReplyEnabled },
  });
  return rows[0];
}

export async function updateCalendarBlock(
  pg: Db,
  opts: {
    accountId: string; workspaceId: string | null; actorUserId: string; id: string;
    input: {
      title?: string; kind?: string; startAt?: string; endAt?: string; timezone?: string;
      notes?: string | null; autoReplyEnabled?: boolean; autoReplyMessage?: string | null;
      backupUserId?: string | null;
    };
  },
): Promise<CalendarBlockRow> {
  const existing = await pg.query<CalendarBlockRow>(
    `SELECT * FROM outreach_calendar_blocks
     WHERE id = $1::uuid AND account_id = $2 AND workspace_id IS NOT DISTINCT FROM $3::uuid LIMIT 1`,
    [opts.id, opts.accountId, opts.workspaceId],
  );
  const current = existing.rows[0];
  if (!current) throw new CalendarBlockError(404, 'BLOCK_NOT_FOUND', 'Calendar block not found.');
  const start = opts.input.startAt !== undefined ? parseDate(opts.input.startAt) : new Date(current.start_at);
  const end = opts.input.endAt !== undefined ? parseDate(opts.input.endAt) : new Date(current.end_at);
  if (!start || !end) throw new CalendarBlockError(422, 'BLOCK_INVALID_TIME', 'Enter valid start and end date/time.');
  if (end.getTime() <= start.getTime()) throw new CalendarBlockError(422, 'BLOCK_INVALID_RANGE', 'Block end must be after start.');
  let backupUserId = current.backup_user_id;
  if (opts.input.backupUserId !== undefined) {
    backupUserId = opts.input.backupUserId || null;
    if (backupUserId && !(await isActiveWorkspaceUser(pg, opts.accountId, opts.workspaceId, backupUserId))) {
      throw new CalendarBlockError(422, 'BLOCK_BACKUP_INVALID', 'Choose an active team member as backup.');
    }
  }
  const timezone = opts.input.timezone !== undefined && isValidTimezone(opts.input.timezone)
    ? normalizeTimezone(opts.input.timezone)
    : current.timezone;
  const { rows } = await pg.query<CalendarBlockRow>(
    `UPDATE outreach_calendar_blocks SET
       title = $2, kind = $3, start_at = $4, end_at = $5, timezone = $6, notes = $7,
       auto_reply_enabled = $8, auto_reply_message = $9, backup_user_id = $10::uuid, updated_at = NOW()
     WHERE id = $1::uuid RETURNING *`,
    [
      current.id,
      opts.input.title !== undefined ? (opts.input.title.trim().slice(0, 255) || current.title) : current.title,
      opts.input.kind && KINDS.has(opts.input.kind) ? opts.input.kind : current.kind,
      start, end, timezone,
      opts.input.notes !== undefined ? (opts.input.notes?.trim().slice(0, 2000) || null) : current.notes,
      opts.input.autoReplyEnabled !== undefined ? opts.input.autoReplyEnabled === true : current.auto_reply_enabled,
      opts.input.autoReplyMessage !== undefined ? (opts.input.autoReplyMessage?.trim().slice(0, 3000) || null) : current.auto_reply_message,
      backupUserId,
    ],
  );
  await logBlockActivity(pg, {
    accountId: opts.accountId, workspaceId: opts.workspaceId, actorUserId: opts.actorUserId,
    type: 'calendar_block.updated', detail: `Updated calendar block: ${rows[0].title}`,
    metadata: { blockId: current.id },
  });
  return rows[0];
}

export async function deleteCalendarBlock(
  pg: Db,
  opts: { accountId: string; workspaceId: string | null; actorUserId: string; id: string },
): Promise<boolean> {
  const { rows } = await pg.query<{ id: string; title: string }>(
    `DELETE FROM outreach_calendar_blocks
     WHERE id = $1::uuid AND account_id = $2 AND workspace_id IS NOT DISTINCT FROM $3::uuid
     RETURNING id, title`,
    [opts.id, opts.accountId, opts.workspaceId],
  );
  if (!rows[0]) return false;
  await logBlockActivity(pg, {
    accountId: opts.accountId, workspaceId: opts.workspaceId, actorUserId: opts.actorUserId,
    type: 'calendar_block.deleted', detail: `Removed calendar block: ${rows[0].title}`,
    metadata: { blockId: rows[0].id },
  });
  return true;
}

/** All global + agent blocks overlapping [from, to) for one agent's availability. */
export async function loadBookingBlocks(
  pg: Db,
  opts: { accountId: string; workspaceId: string | null; userId: string; from: Date; to: Date },
): Promise<CalendarBlockRow[]> {
  try {
    const { rows } = await pg.query<CalendarBlockRow>(
      `SELECT * FROM outreach_calendar_blocks
       WHERE account_id = $1 AND workspace_id IS NOT DISTINCT FROM $2::uuid
         AND (user_id IS NULL OR user_id = $3::uuid)
         AND start_at < $5::timestamptz AND end_at > $4::timestamptz
       ORDER BY start_at ASC`,
      [opts.accountId, opts.workspaceId, opts.userId, opts.from, opts.to],
    );
    return rows;
  } catch {
    return [];
  }
}

/** Global + agent blocks active at `at`, agent-specific first. */
export async function getActiveBlocksForUser(
  pg: Db,
  opts: { accountId: string; workspaceId: string | null; userId: string | null; at?: Date },
): Promise<CalendarBlockRow[]> {
  const at = opts.at ?? new Date();
  try {
    const { rows } = await pg.query<CalendarBlockRow>(
      `SELECT b.*, u.display_name AS user_name, bu.display_name AS backup_user_name
       FROM outreach_calendar_blocks b
       LEFT JOIN users u ON u.id = b.user_id
       LEFT JOIN users bu ON bu.id = b.backup_user_id
       WHERE b.account_id = $1 AND b.workspace_id IS NOT DISTINCT FROM $2::uuid
         AND (b.user_id IS NULL OR b.user_id = $3::uuid)
         AND b.start_at <= $4 AND b.end_at > $4
       ORDER BY (b.user_id IS NOT NULL) DESC, b.created_at DESC`,
      [opts.accountId, opts.workspaceId, opts.userId, at],
    );
    return rows;
  } catch {
    return [];
  }
}
