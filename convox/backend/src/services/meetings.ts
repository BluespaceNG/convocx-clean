/**
 * Growth Phase 3B — meeting calendar, public booking, reminders & ownership.
 *
 * Everything is workspace-scoped. Public booking uses an unguessable per-user
 * token; slot availability is computed from the agent's booking link
 * availability in their timezone and serialized with a row lock on the link
 * to prevent double-booking. Meetings link to the existing Contacts/CRM,
 * outreach lead and Inbox conversation so the agent gets a full prep view.
 */
import crypto from 'node:crypto';
import type { Pool } from 'pg';
import type { Db } from './conversations';
import { logger } from '../config/logger';
import { sendPushToUsers } from './push';
import { isActiveWorkspaceUser } from './workspaceUsers';
import { loadBookingBlocks } from './calendarBlocks';
import {
  isSlotBookable,
  listAvailableSlots,
  normalizeBookingAvailability,
} from './meetingSchedule';
import { zonedParts, zonedTimeToUtc } from './outreachSchedule';
import { bookingManageUrl, buildMeetingIcs, sendMeetingInviteEmail } from './meetingInvites';

export class MeetingError extends Error {
  status: number;
  code: string;
  details?: Record<string, unknown>;
  constructor(status: number, code: string, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'MeetingError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export interface BookingLinkRow {
  id: string;
  account_id: string;
  workspace_id: string | null;
  user_id: string;
  token: string;
  timezone: string;
  avail_days: number[];
  window_start: string;
  window_end: string;
  slot_minutes: number;
  active: boolean;
  created_at: string;
  updated_at: string;
}

export interface MeetingRow {
  id: string;
  account_id: string;
  workspace_id: string | null;
  assigned_to: string | null;
  lead_id: string | null;
  contact_id: string | null;
  conversation_id: string | null;
  title: string;
  scheduled_at: string;
  duration_minutes: number;
  timezone: string;
  status: string;
  location: string | null;
  booked_by_name: string | null;
  booked_by_email: string | null;
  booked_by_phone: string | null;
  notes: string | null;
  source: string;
  reminder_sent_at: string | null;
  manage_token?: string;
  ics_sequence?: number;
  confirmation_sent_at?: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  assigned_to_name?: string | null;
  assigned_to_email?: string | null;
  contact_name?: string | null;
  contact_email?: string | null;
  contact_phone?: string | null;
  company_name?: string | null;
  lead_status?: string | null;
}

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const MEETING_STATUSES = new Set(['scheduled', 'completed', 'cancelled', 'no_show']);

function parseDate(value: unknown): Date | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

function timeToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

/** Manual meetings must respect the assigned agent's blocked calendar, existing
 *  scheduled meetings and (when a booking link exists) their working hours.
 *  Public booking has its own row-locked slot check; this protects quick
 *  booking from the Inbox conversation or a live call. */
async function assertManualMeetingSlotAvailable(
  pg: Db,
  opts: {
    accountId: string;
    workspaceId: string | null;
    assignedTo: string;
    when: Date;
    durationMinutes: number;
    excludeMeetingId?: string | null;
  },
): Promise<void> {
  const duration = Math.max(5, Math.min(240, Math.round(Number(opts.durationMinutes) || 30)));
  const end = new Date(opts.when.getTime() + duration * 60_000);

  const block = await pg.query<{ title: string; kind: string }>(
    `SELECT title, kind FROM outreach_calendar_blocks
     WHERE account_id = $1 AND workspace_id IS NOT DISTINCT FROM $2::uuid
       AND (user_id IS NULL OR user_id = $3::uuid)
       AND start_at < $5 AND end_at > $4
     ORDER BY start_at ASC LIMIT 1`,
    [opts.accountId, opts.workspaceId, opts.assignedTo, opts.when, end],
  );
  if (block.rows[0]) {
    throw new MeetingError(
      409,
      'MEETING_TIME_BLOCKED',
      `That time is blocked on this agent's calendar (${block.rows[0].title}). Pick a slot outside the block.`,
    );
  }

  const overlap = await pg.query<{
    id: string; title: string; scheduled_at: string; duration_minutes: number; timezone: string;
  }>(
    `SELECT id, title, scheduled_at, duration_minutes, timezone FROM outreach_meetings
     WHERE account_id = $1 AND workspace_id IS NOT DISTINCT FROM $2::uuid
       AND assigned_to = $3::uuid AND status = 'scheduled'
       AND ($6::uuid IS NULL OR id <> $6::uuid)
       AND scheduled_at < $5
       AND scheduled_at + (GREATEST(5, duration_minutes) * INTERVAL '1 minute') > $4
     ORDER BY scheduled_at ASC LIMIT 1`,
    [opts.accountId, opts.workspaceId, opts.assignedTo, opts.when, end, opts.excludeMeetingId ?? null],
  );
  if (overlap.rows[0]) {
    throw new MeetingError(
      409,
      'MEETING_TIME_CONFLICT',
      'That time is already booked on this agent\'s calendar. Pick another open slot.',
    );
  }

  const linkRes = await pg.query<{
    timezone: string; avail_days: number[]; window_start: string; window_end: string; slot_minutes: number;
  }>(
    `SELECT timezone, avail_days, window_start, window_end, slot_minutes
     FROM outreach_booking_links
     WHERE account_id = $1 AND workspace_id IS NOT DISTINCT FROM $2::uuid
       AND user_id = $3::uuid AND active = TRUE
     ORDER BY created_at ASC LIMIT 1`,
    [opts.accountId, opts.workspaceId, opts.assignedTo],
  );
  const link = linkRes.rows[0];
  if (!link) return;
  const avail = normalizeBookingAvailability(link);
  const local = zonedParts(opts.when, avail.timezone);
  const startMinutes = timeToMinutes(avail.windowStart);
  const endMinutes = timeToMinutes(avail.windowEnd);
  const minuteOfDay = local.hour * 60 + local.minute;
  if (!avail.availDays.includes(local.isoWeekday)) {
    throw new MeetingError(
      422,
      'MEETING_OUTSIDE_AVAILABILITY',
      `That day is outside this agent's working days (${avail.timezone}). Pick an available day or update their booking availability.`,
    );
  }
  if (minuteOfDay < startMinutes || minuteOfDay + duration > endMinutes) {
    throw new MeetingError(
      422,
      'MEETING_OUTSIDE_AVAILABILITY',
      `That time is outside this agent's working hours (${avail.windowStart}-${avail.windowEnd} ${avail.timezone}). Pick a time inside their availability.`,
    );
  }
}

interface CustomerMeetingScope {
  accountId: string;
  workspaceId: string | null;
  assignedTo: string;
  leadId?: string | null;
  contactId?: string | null;
  conversationId?: string | null;
  excludeMeetingId?: string | null;
}

/** Find an existing scheduled meeting for the same customer with this agent.
 *  Meetings with other agents are deliberately outside this scope. */
async function findCustomerMeetingForAgent(
  pg: Db,
  scope: CustomerMeetingScope,
): Promise<{ id: string; title: string; scheduled_at: string; duration_minutes: number; timezone: string; status: string } | null> {
  if (!scope.leadId && !scope.contactId && !scope.conversationId) return null;
  const res = await pg.query<{ id: string; title: string; scheduled_at: string; duration_minutes: number; timezone: string; status: string }>(
    `SELECT id, title, scheduled_at, duration_minutes, timezone, status
     FROM outreach_meetings
     WHERE account_id = $1 AND workspace_id IS NOT DISTINCT FROM $2::uuid
       AND assigned_to = $3::uuid AND status = 'scheduled'
       AND ($7::uuid IS NULL OR id <> $7::uuid)
       AND (
         ($4::uuid IS NOT NULL AND lead_id = $4::uuid)
         OR ($5::uuid IS NOT NULL AND contact_id = $5::uuid)
         OR ($6::uuid IS NOT NULL AND conversation_id = $6::uuid)
       )
     ORDER BY scheduled_at ASC LIMIT 1`,
    [
      scope.accountId, scope.workspaceId, scope.assignedTo,
      scope.leadId ?? null, scope.contactId ?? null, scope.conversationId ?? null,
      scope.excludeMeetingId ?? null,
    ],
  );
  const row = res.rows[0];
  if (!row) return null;
  return {
    id: row.id, title: row.title, scheduled_at: row.scheduled_at,
    duration_minutes: Number(row.duration_minutes) || 30, timezone: row.timezone || 'UTC', status: row.status,
  };
}

function meetingRowSummary(row: { id: string; title: string; scheduled_at: string; duration_minutes: number; timezone: string; status?: string }) {
  return {
    id: row.id, title: row.title, scheduled_at: row.scheduled_at,
    duration_minutes: Number(row.duration_minutes) || 30, timezone: row.timezone || 'UTC',
    status: row.status ?? 'scheduled',
  };
}

async function logActivity(
  pg: Db,
  opts: {
    accountId: string; workspaceId: string | null; campaignId?: string | null;
    leadId?: string | null; actorUserId?: string | null; type: string; detail: string;
    metadata?: Record<string, unknown>;
  },
): Promise<void> {
  try {
    await pg.query(
      `INSERT INTO outreach_activities (account_id, workspace_id, campaign_id, lead_id, actor_user_id, type, detail, metadata)
       VALUES ($1, $2, $3::uuid, $4::uuid, $5::uuid, $6, $7, $8::jsonb)`,
      [
        opts.accountId, opts.workspaceId, opts.campaignId ?? null, opts.leadId ?? null,
        opts.actorUserId ?? null, opts.type, opts.detail.slice(0, 500),
        JSON.stringify(opts.metadata ?? {}),
      ],
    );
  } catch (err) {
    logger.warn({ err, type: opts.type }, 'Meeting activity log failed');
  }
}

export { isActiveWorkspaceUser };

// ── Booking links ─────────────────────────────────────────────────────
export async function ensureBookingLink(
  pg: Db,
  opts: { accountId: string; workspaceId: string | null; userId: string },
): Promise<BookingLinkRow> {
  const existing = await pg.query<BookingLinkRow>(
    'SELECT * FROM outreach_booking_links WHERE user_id = $1 AND account_id = $2 LIMIT 1',
    [opts.userId, opts.accountId],
  );
  if (existing.rows[0]) return existing.rows[0];
  const token = crypto.randomBytes(24).toString('base64url');
  await pg.query(
    `INSERT INTO outreach_booking_links (account_id, workspace_id, user_id, token)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (user_id) DO NOTHING`,
    [opts.accountId, opts.workspaceId, opts.userId, token],
  );
  const created = await pg.query<BookingLinkRow>(
    'SELECT * FROM outreach_booking_links WHERE user_id = $1 AND account_id = $2 LIMIT 1',
    [opts.userId, opts.accountId],
  );
  if (!created.rows[0]) throw new MeetingError(500, 'BOOKING_LINK_FAILED', 'Could not create booking link');
  return created.rows[0];
}

export async function updateBookingLink(
  pg: Db,
  opts: { accountId: string; workspaceId: string | null; userId: string; input: Record<string, unknown> },
): Promise<BookingLinkRow> {
  const link = await ensureBookingLink(pg, opts);
  const avail = normalizeBookingAvailability({ ...link, ...opts.input });
  const active = opts.input.active === undefined ? link.active : opts.input.active === true;
  const { rows } = await pg.query<BookingLinkRow>(
    `UPDATE outreach_booking_links SET
       timezone = $2, avail_days = $3::int[], window_start = $4, window_end = $5,
       slot_minutes = $6, active = $7, updated_at = NOW()
     WHERE id = $1 RETURNING *`,
    [link.id, avail.timezone, avail.availDays, avail.windowStart, avail.windowEnd, avail.slotMinutes, active],
  );
  return rows[0] ?? { ...link, ...avail, active };
}

// ── Public booking availability ───────────────────────────────────────
export async function getPublicBookingAvailability(pg: Db, token: string) {
  if (!token || token.length < 10) return null;
  const { rows } = await pg.query<BookingLinkRow & {
    user_name: string | null; account_name: string | null; workspace_name: string | null;
  }>(
    `SELECT bl.*, u.display_name AS user_name, a.name AS account_name, w.name AS workspace_name
     FROM outreach_booking_links bl
     JOIN users u ON u.id = bl.user_id
     JOIN accounts a ON a.id = bl.account_id
     LEFT JOIN workspaces w ON w.id = bl.workspace_id
     WHERE bl.token = $1 AND bl.active = true
     LIMIT 1`,
    [token],
  );
  const link = rows[0];
  if (!link) return null;
  const busy = await pg.query<{ scheduled_at: string; duration_minutes: number }>(
    `SELECT scheduled_at, duration_minutes FROM outreach_meetings
     WHERE assigned_to = $1 AND status = 'scheduled'
       AND scheduled_at >= NOW() - INTERVAL '1 day' AND scheduled_at <= NOW() + INTERVAL '20 days'`,
    [link.user_id],
  );
  const now = new Date();
  const blocks = await loadBookingBlocks(pg, {
    accountId: link.account_id, workspaceId: link.workspace_id, userId: link.user_id,
    from: now, to: new Date(now.getTime() + 20 * 86_400_000),
  });
  const blockedBusy = blocks.map((b) => ({
    scheduled_at: b.start_at,
    duration_minutes: Math.max(1, Math.ceil((new Date(b.end_at).getTime() - new Date(b.start_at).getTime()) / 60_000)),
  }));
  const avail = normalizeBookingAvailability(link);
  const days = listAvailableSlots(avail, [...busy.rows, ...blockedBusy], { from: now, days: 14, minNoticeMinutes: 30 });
  return {
    agentName: (link.user_name || 'Your host').trim(),
    workspaceName: (link.workspace_name || link.account_name || 'ConvoCX').trim(),
    timezone: avail.timezone,
    slotMinutes: avail.slotMinutes,
    openDays: avail.availDays,
    windowStart: avail.windowStart,
    windowEnd: avail.windowEnd,
    days,
  };
}

/** Authenticated agent calendar for the in-app Book meeting dialog: open
 *  slots plus existing scheduled meetings and calendar blocks for the next
 *  14 days. Mirrors the public booking availability maths. */
export async function getAgentBookingAvailability(
  pg: Db,
  opts: {
    accountId: string; workspaceId: string | null; userId: string;
    leadId?: string | null; contactId?: string | null; conversationId?: string | null;
  },
) {
  const link = await ensureBookingLink(pg, opts);
  const meta = await pg.query<{ user_name: string | null; account_name: string | null; workspace_name: string | null }>(
    `SELECT u.display_name AS user_name, a.name AS account_name, w.name AS workspace_name
     FROM users u JOIN accounts a ON a.id = u.account_id
     LEFT JOIN workspaces w ON w.id = u.workspace_id
     WHERE u.id = $1::uuid LIMIT 1`,
    [opts.userId],
  );
  const info = meta.rows[0] ?? { user_name: null, account_name: null, workspace_name: null };

  // Resolve the customer record so only that customer's existing meeting with
  // this agent is shown in the Book meeting dialog. Other customers' meetings
  // still make slots unavailable but are never listed or rescheduled here.
  let leadId = opts.leadId ?? null;
  let contactId = opts.contactId ?? null;
  let conversationId = opts.conversationId ?? null;
  try {
    if (leadId) {
      const leadRow = await pg.query<{ contact_id: string | null; conversation_id: string | null }>(
        `SELECT contact_id, conversation_id FROM outreach_leads
         WHERE id = $1::uuid AND account_id = $2 AND workspace_id IS NOT DISTINCT FROM $3::uuid LIMIT 1`,
        [leadId, opts.accountId, opts.workspaceId],
      );
      if (leadRow.rows[0]) {
        contactId = contactId ?? leadRow.rows[0].contact_id ?? null;
        conversationId = conversationId ?? leadRow.rows[0].conversation_id ?? null;
      }
    } else if (conversationId) {
      const leadRow = await pg.query<{ id: string; contact_id: string | null }>(
        `SELECT id, contact_id FROM outreach_leads
         WHERE conversation_id = $1::uuid AND account_id = $2 AND workspace_id IS NOT DISTINCT FROM $3::uuid
         ORDER BY updated_at DESC LIMIT 1`,
        [conversationId, opts.accountId, opts.workspaceId],
      );
      if (leadRow.rows[0]) {
        leadId = leadRow.rows[0].id;
        contactId = contactId ?? leadRow.rows[0].contact_id ?? null;
      }
    } else if (contactId) {
      const leadRow = await pg.query<{ id: string; conversation_id: string | null }>(
        `SELECT id, conversation_id FROM outreach_leads
         WHERE contact_id = $1::uuid AND account_id = $2 AND workspace_id IS NOT DISTINCT FROM $3::uuid
         ORDER BY updated_at DESC LIMIT 1`,
        [contactId, opts.accountId, opts.workspaceId],
      );
      if (leadRow.rows[0]) {
        leadId = leadRow.rows[0].id;
        conversationId = conversationId ?? leadRow.rows[0].conversation_id ?? null;
      }
    }
  } catch { /* customer scope is advisory for read-only availability */ }

  const busy = await pg.query<{
    id: string; title: string; scheduled_at: string; duration_minutes: number; timezone: string;
    status: string; lead_id: string | null; contact_id: string | null; conversation_id: string | null;
  }>(
    `SELECT id, title, scheduled_at, duration_minutes, timezone, status, lead_id, contact_id, conversation_id
     FROM outreach_meetings
     WHERE assigned_to = $1 AND account_id = $2 AND workspace_id IS NOT DISTINCT FROM $3::uuid
       AND status = 'scheduled'
       AND scheduled_at >= NOW() - INTERVAL '1 day' AND scheduled_at <= NOW() + INTERVAL '20 days'
     ORDER BY scheduled_at ASC`,
    [opts.userId, opts.accountId, opts.workspaceId],
  );
  const matchesCustomer = (m: { lead_id: string | null; contact_id: string | null; conversation_id: string | null }) =>
    Boolean((leadId && m.lead_id === leadId)
      || (contactId && m.contact_id === contactId)
      || (conversationId && m.conversation_id === conversationId));
  const customerMeetings = busy.rows.filter(matchesCustomer).map((m) => ({
    id: m.id, title: m.title, scheduled_at: m.scheduled_at,
    duration_minutes: Number(m.duration_minutes) || 30, timezone: m.timezone || link.timezone,
    status: m.status, lead_id: m.lead_id, contact_id: m.contact_id, conversation_id: m.conversation_id,
  }));

  const now = new Date();
  const blocks = await loadBookingBlocks(pg, {
    accountId: opts.accountId, workspaceId: opts.workspaceId, userId: opts.userId,
    from: now, to: new Date(now.getTime() + 20 * 86_400_000),
  });
  const blockedBusy = blocks.map((b) => ({
    scheduled_at: b.start_at,
    duration_minutes: Math.max(1, Math.ceil((new Date(b.end_at).getTime() - new Date(b.start_at).getTime()) / 60_000)),
  }));
  const avail = normalizeBookingAvailability(link);
  const days = listAvailableSlots(avail, [...busy.rows, ...blockedBusy], { from: now, days: 14, minNoticeMinutes: 30 });

  // Build a complete 14-day calendar (including non-working days and blocked
  // leave days) so the dialog marks closed days explicitly instead of hiding them.
  const slotsByDate = new Map(days.map((d) => [d.date, d.slots]));
  const localToday = zonedParts(now, avail.timezone);
  const baseUtc = Date.UTC(localToday.year, localToday.month - 1, localToday.day);
  const dayFmt = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' });
  const calendarDays: Array<Record<string, unknown>> = [];
  for (let offset = 0; offset < 14; offset += 1) {
    const localDate = new Date(baseUtc + offset * 86_400_000);
    const year = localDate.getUTCFullYear();
    const month = localDate.getUTCMonth() + 1;
    const day = localDate.getUTCDate();
    const date = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const dow = localDate.getUTCDay();
    const isoWeekday = dow === 0 ? 7 : dow;
    const isWorkingDay = avail.availDays.includes(isoWeekday);
    const nextLocal = new Date(baseUtc + (offset + 1) * 86_400_000);
    const dayStart = zonedTimeToUtc(year, month, day, 0, 0, avail.timezone);
    const dayEnd = zonedTimeToUtc(
      nextLocal.getUTCFullYear(), nextLocal.getUTCMonth() + 1, nextLocal.getUTCDate(), 0, 0, avail.timezone,
    );
    const dayBlocks = blocks.filter((b) => {
      const bs = new Date(b.start_at).getTime();
      const be = new Date(b.end_at).getTime();
      return bs < dayEnd.getTime() && be > dayStart.getTime();
    }).map((b) => ({
      id: b.id, title: b.title, kind: b.kind, start_at: b.start_at, end_at: b.end_at,
      user_id: b.user_id ?? null,
    }));
    const slots = slotsByDate.get(date) ?? [];
    const status = !isWorkingDay
      ? 'non_working'
      : slots.length > 0
        ? (dayBlocks.length > 0 ? 'partial' : 'open')
        : dayBlocks.length > 0 ? 'blocked' : 'full';
    calendarDays.push({
      date, label: dayFmt.format(localDate), isoWeekday, isWorkingDay,
      windowStart: avail.windowStart, windowEnd: avail.windowEnd,
      slots, blocks: dayBlocks, status,
    });
  }

  return {
    userId: opts.userId,
    agentName: (info.user_name || 'Agent').trim(),
    workspaceName: (info.workspace_name || info.account_name || 'ConvoCX').trim(),
    timezone: avail.timezone,
    slotMinutes: avail.slotMinutes,
    openDays: avail.availDays,
    windowStart: avail.windowStart,
    windowEnd: avail.windowEnd,
    days,
    calendarDays,
    meetings: customerMeetings,
    blocks: blocks.map((b) => ({
      id: b.id, title: b.title, kind: b.kind, start_at: b.start_at, end_at: b.end_at,
    })),
    customerScope: { leadId, contactId, conversationId },
  };
}

export interface PublicBookInput {
  scheduledAt: string;
  name: string;
  email: string;
  phone?: string;
  company?: string;
  notes?: string;
  timezone?: string;
}

/** Atomic public booking: validates slot under link row lock, links/creates
 *  CRM contact + matching lead, inserts meeting and logs/notifies the agent. */
export async function bookMeetingFromToken(pool: Pool, token: string, input: PublicBookInput): Promise<{
  ok: boolean; status: number; error?: string; code?: string;
  meeting?: Record<string, unknown>;
}> {
  const name = String(input.name ?? '').trim().slice(0, 255);
  const email = String(input.email ?? '').trim().toLowerCase().slice(0, 320);
  if (!name) return { ok: false, status: 422, error: 'Enter your name', code: 'BOOKING_NAME_REQUIRED' };
  if (!EMAIL_RE.test(email)) return { ok: false, status: 422, error: 'Enter a valid email address', code: 'BOOKING_EMAIL_INVALID' };
  const when = parseDate(input.scheduledAt);
  if (!when) return { ok: false, status: 422, error: 'Choose a valid time slot', code: 'BOOKING_SLOT_INVALID' };
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const linkRes = await client.query<BookingLinkRow & {
      user_name: string | null; account_name: string | null; workspace_name: string | null;
    }>(
      `SELECT bl.*, u.display_name AS user_name, a.name AS account_name, w.name AS workspace_name
       FROM outreach_booking_links bl
       JOIN users u ON u.id = bl.user_id
       JOIN accounts a ON a.id = bl.account_id
       LEFT JOIN workspaces w ON w.id = bl.workspace_id
       WHERE bl.token = $1 AND bl.active = true
       FOR UPDATE OF bl`,
      [token],
    );
    const link = linkRes.rows[0];
    if (!link) {
      await client.query('ROLLBACK');
      return { ok: false, status: 404, error: 'This booking link is unavailable.', code: 'BOOKING_LINK_UNAVAILABLE' };
    }
    const busy = await client.query<{ scheduled_at: string; duration_minutes: number }>(
      `SELECT scheduled_at, duration_minutes FROM outreach_meetings
       WHERE assigned_to = $1 AND status = 'scheduled'
         AND scheduled_at >= NOW() - INTERVAL '1 day' AND scheduled_at <= NOW() + INTERVAL '20 days'`,
      [link.user_id],
    );
    const now = new Date();
    const blocks = await loadBookingBlocks(client, {
      accountId: link.account_id, workspaceId: link.workspace_id, userId: link.user_id,
      from: now, to: new Date(now.getTime() + 20 * 86_400_000),
    });
    const blockedBusy = blocks.map((b) => ({
      scheduled_at: b.start_at,
      duration_minutes: Math.max(1, Math.ceil((new Date(b.end_at).getTime() - new Date(b.start_at).getTime()) / 60_000)),
    }));
    const avail = normalizeBookingAvailability(link);
    const days = listAvailableSlots(avail, [...busy.rows, ...blockedBusy], { from: now, days: 14, minNoticeMinutes: 30 });
    if (!isSlotBookable(days, when)) {
      await client.query('ROLLBACK');
      return { ok: false, status: 422, error: 'That time is no longer available — choose another slot.', code: 'BOOKING_SLOT_TAKEN' };
    }

    const accountId = link.account_id;
    const workspaceId = link.workspace_id;
    const assignedTo = link.user_id;
    const phone = input.phone?.trim().slice(0, 80) || null;
    const company = input.company?.trim().slice(0, 255) || null;

    // Upsert CRM contact by email in this workspace.
    const existingContact = await client.query<{ id: string }>(
      `SELECT id FROM contacts
       WHERE account_id = $1 AND workspace_id IS NOT DISTINCT FROM $2::uuid AND lower(email) = $3
       ORDER BY updated_at DESC LIMIT 1`,
      [accountId, workspaceId, email],
    );
    let contactId: string | null = existingContact.rows[0]?.id ?? null;
    if (contactId) {
      await client.query(
        `UPDATE contacts SET name = COALESCE(NULLIF($2, ''), name), phone = COALESCE($3, phone),
           owner_id = COALESCE(owner_id, $4::uuid), updated_at = NOW()
         WHERE id = $1::uuid AND account_id = $5`,
        [contactId, name, phone, assignedTo, accountId],
      );
    } else {
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO contacts (account_id, workspace_id, name, email, phone, lifecycle_stage, lead_source, owner_id, additional_attributes)
         VALUES ($1, $2, $3, $4, $5, 'lead', 'Booking link', $6::uuid, $7::jsonb) RETURNING id`,
        [accountId, workspaceId, name, email, phone, assignedTo, JSON.stringify({ company, source: 'booking_link' })],
      );
      contactId = inserted.rows[0]?.id ?? null;
    }

    // Match an existing Growth lead by email and hand ownership to the host.
    const leadRes = await client.query<{ id: string; campaign_id: string; contact_id: string | null; conversation_id: string | null }>(
      `SELECT id, campaign_id, contact_id, conversation_id FROM outreach_leads
       WHERE account_id = $1 AND workspace_id IS NOT DISTINCT FROM $2::uuid AND lower(contact_email) = $3
       ORDER BY updated_at DESC LIMIT 1`,
      [accountId, workspaceId, email],
    );
    const lead = leadRes.rows[0] ?? null;
    if (lead) {
      await client.query(
        `UPDATE outreach_leads SET
           owner_id = COALESCE(owner_id, $2::uuid),
           contact_id = COALESCE(contact_id, $3::uuid),
           last_activity_at = NOW(), updated_at = NOW()
         WHERE id = $1::uuid`,
        [lead.id, assignedTo, contactId],
      ).catch(() => undefined);
    }

    const title = `Meeting with ${name}${company ? ` (${company})` : ''}`.slice(0, 255);
    const inserted = await client.query<MeetingRow>(
      `INSERT INTO outreach_meetings (
         account_id, workspace_id, assigned_to, lead_id, contact_id, conversation_id,
         title, scheduled_at, duration_minutes, timezone, status, location,
         booked_by_name, booked_by_email, booked_by_phone, notes, source
       ) VALUES ($1, $2, $3::uuid, $4::uuid, $5::uuid, $6::uuid,
                 $7, $8, $9, $10, 'scheduled', $11, $12, $13, $14, $15, 'booking_link')
       RETURNING *`,
      [
        accountId, workspaceId, assignedTo, lead?.id ?? null, contactId, lead?.conversation_id ?? null,
        title, when, avail.slotMinutes, avail.timezone,
        phone ? `Call ${phone}` : 'Booking link', name, email, phone,
        input.notes?.trim().slice(0, 5000) || null,
      ],
    );
    const meeting = inserted.rows[0];
    await logActivity(client, {
      accountId, workspaceId, campaignId: lead?.campaign_id ?? null, leadId: lead?.id ?? null,
      actorUserId: null, type: 'meeting.booked',
      detail: `New meeting booked: ${title} · ${when.toISOString()} with ${link.user_name || 'agent'}`,
      metadata: { meetingId: meeting.id, assignedTo, contactId, leadId: lead?.id ?? null, source: 'booking_link' },
    });
    await client.query('COMMIT');

    const workspaceName = (link.workspace_name || link.account_name || 'ConvoCX').trim();
    const invite = await sendMeetingInviteEmail(pool, {
      accountId, workspaceId, bookingToken: token, meeting, attendeeName: name,
      attendeeEmail: email, workspaceName,
    });
    // Agent push notification (best-effort; in-app banner polls upcoming meetings).
    void sendPushToUsers(pool, [assignedTo], {
      title: 'New meeting booked',
      body: `${name}${company ? ` · ${company}` : ''} · ${when.toISOString()}`,
      url: `/#/growth?meeting=${meeting.id}`,
      tag: `meeting-${meeting.id}`,
    }).catch(() => 0);

    return {
      ok: true,
      status: 201,
      meeting: {
        id: meeting.id,
        title: meeting.title,
        scheduled_at: meeting.scheduled_at,
        duration_minutes: meeting.duration_minutes,
        timezone: meeting.timezone,
        status: meeting.status,
        agentName: (link.user_name || 'Your host').trim(),
        workspaceName,
        location: meeting.location,
        manageToken: meeting.manage_token,
        rescheduleUrl: invite.rescheduleUrl,
        emailSent: invite.sent,
      },
    };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    logger.error({ err }, 'Public meeting booking failed');
    return { ok: false, status: 500, error: 'Could not book this meeting. Please try again.', code: 'BOOKING_FAILED' };
  } finally {
    client.release();
  }
}

export interface PublicMeetingInfo {
  id: string;
  title: string;
  scheduled_at: string;
  duration_minutes: number;
  timezone: string;
  status: string;
  location: string | null;
  agentName: string;
  workspaceName: string;
  attendeeName: string | null;
}

/** Load one booking for the public manage/reschedule flow (token + manage token). */
export async function getPublicMeetingForManage(
  pg: Db,
  token: string,
  meetingId: string,
  manageToken: string,
): Promise<PublicMeetingInfo | null> {
  if (!token || token.length < 10 || !/^[0-9a-f-]{36}$/i.test(meetingId) || !/^[0-9a-f-]{36}$/i.test(manageToken)) return null;
  try {
    const { rows } = await pg.query<{
      id: string; title: string; scheduled_at: string; duration_minutes: number; timezone: string;
      status: string; location: string | null; booked_by_name: string | null;
      user_name: string | null; account_name: string | null; workspace_name: string | null;
    }>(
      `SELECT m.id, m.title, m.scheduled_at, m.duration_minutes, m.timezone, m.status, m.location,
              m.booked_by_name, u.display_name AS user_name, a.name AS account_name, w.name AS workspace_name
       FROM outreach_meetings m
       JOIN outreach_booking_links bl
         ON bl.user_id = m.assigned_to AND bl.account_id = m.account_id AND bl.token = $1 AND bl.active = TRUE
       JOIN users u ON u.id = m.assigned_to
       JOIN accounts a ON a.id = m.account_id
       LEFT JOIN workspaces w ON w.id = m.workspace_id
       WHERE m.id = $2::uuid AND m.manage_token = $3::uuid
       LIMIT 1`,
      [token, meetingId, manageToken],
    );
    const row = rows[0];
    if (!row) return null;
    return {
      id: row.id,
      title: row.title,
      scheduled_at: row.scheduled_at,
      duration_minutes: Number(row.duration_minutes),
      timezone: row.timezone,
      status: row.status,
      location: row.location,
      agentName: (row.user_name || 'Your host').trim(),
      workspaceName: (row.workspace_name || row.account_name || 'ConvoCX').trim(),
      attendeeName: row.booked_by_name,
    };
  } catch (err) {
    logger.warn({ err }, 'Failed to load public meeting for manage');
    return null;
  }
}

/** Render a downloadable .ics for a managed booking (same UID/sequence as the
 *  emailed invite so importing it updates the calendar entry). */
export async function getPublicMeetingIcs(
  pg: Db,
  token: string,
  meetingId: string,
  manageToken: string,
): Promise<{ filename: string; ics: string } | null> {
  if (!token || token.length < 10 || !/^[0-9a-f-]{36}$/i.test(meetingId) || !/^[0-9a-f-]{36}$/i.test(manageToken)) return null;
  try {
    const { rows } = await pg.query<MeetingRow & { user_name: string | null; user_email: string | null }>(
      `SELECT m.*, u.display_name AS user_name, u.email AS user_email
       FROM outreach_meetings m
       JOIN outreach_booking_links bl
         ON bl.user_id = m.assigned_to AND bl.account_id = m.account_id AND bl.token = $1 AND bl.active = TRUE
       JOIN users u ON u.id = m.assigned_to
       WHERE m.id = $2::uuid AND m.manage_token = $3::uuid
       LIMIT 1`,
      [token, meetingId, manageToken],
    );
    const meeting = rows[0];
    if (!meeting) return null;
    const rescheduleUrl = bookingManageUrl(token, meeting);
    const ics = buildMeetingIcs({
      meeting,
      agentName: (meeting.user_name || 'Your host').trim(),
      agentEmail: meeting.user_email || 'no-reply@convocx.com',
      attendeeName: meeting.booked_by_name || 'Guest',
      attendeeEmail: meeting.booked_by_email || '',
      rescheduleUrl,
    });
    return { filename: 'meeting.ics', ics };
  } catch (err) {
    logger.warn({ err }, 'Failed to build public meeting .ics');
    return null;
  }
}

/** Reschedule the same booking (edit date) with slot re-validation, activity
 *  log, updated .ics invite email (sequence incremented) and agent push. */
export async function rescheduleMeetingFromToken(
  pool: Pool,
  token: string,
  meetingId: string,
  manageToken: string,
  scheduledAtInput: string,
): Promise<{
  ok: boolean; status: number; error?: string; code?: string;
  meeting?: Record<string, unknown>;
}> {
  const when = parseDate(scheduledAtInput);
  if (!when) return { ok: false, status: 422, error: 'Choose a valid time slot', code: 'BOOKING_SLOT_INVALID' };
  if (!token || token.length < 10 || !/^[0-9a-f-]{36}$/i.test(meetingId) || !/^[0-9a-f-]{36}$/i.test(manageToken)) {
    return { ok: false, status: 404, error: 'This booking could not be found.', code: 'BOOKING_NOT_FOUND' };
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const found = await client.query<MeetingRow & {
      link_user_id: string; user_name: string | null; account_name: string | null; workspace_name: string | null;
    }>(
      `SELECT m.*, bl.user_id AS link_user_id, u.display_name AS user_name,
              a.name AS account_name, w.name AS workspace_name
       FROM outreach_booking_links bl
       JOIN outreach_meetings m
         ON m.assigned_to = bl.user_id AND m.account_id = bl.account_id AND m.workspace_id IS NOT DISTINCT FROM bl.workspace_id
       JOIN users u ON u.id = bl.user_id
       JOIN accounts a ON a.id = bl.account_id
       LEFT JOIN workspaces w ON w.id = bl.workspace_id
       WHERE bl.token = $1 AND bl.active = TRUE
         AND m.id = $2::uuid AND m.manage_token = $3::uuid
       FOR UPDATE OF bl, m`,
      [token, meetingId, manageToken],
    );
    const current = found.rows[0];
    if (!current) {
      await client.query('ROLLBACK');
      return { ok: false, status: 404, error: 'This booking could not be found.', code: 'BOOKING_NOT_FOUND' };
    }
    if (current.status !== 'scheduled') {
      await client.query('ROLLBACK');
      return { ok: false, status: 409, error: 'This meeting can no longer be changed.', code: 'BOOKING_NOT_EDITABLE' };
    }
    const busy = await client.query<{ scheduled_at: string; duration_minutes: number }>(
      `SELECT scheduled_at, duration_minutes FROM outreach_meetings
       WHERE assigned_to = $1 AND status = 'scheduled' AND id <> $2::uuid
         AND scheduled_at >= NOW() - INTERVAL '1 day' AND scheduled_at <= NOW() + INTERVAL '20 days'`,
      [current.assigned_to, current.id],
    );
    const now = new Date();
    const blocks = await loadBookingBlocks(client, {
      accountId: current.account_id, workspaceId: current.workspace_id, userId: current.link_user_id,
      from: now, to: new Date(now.getTime() + 20 * 86_400_000),
    });
    const blockedBusy = blocks.map((b) => ({
      scheduled_at: b.start_at,
      duration_minutes: Math.max(1, Math.ceil((new Date(b.end_at).getTime() - new Date(b.start_at).getTime()) / 60_000)),
    }));
    const link = await client.query<BookingLinkRow>(
      'SELECT * FROM outreach_booking_links WHERE token = $1 LIMIT 1',
      [token],
    );
    const avail = normalizeBookingAvailability(link.rows[0] ?? current);
    const days = listAvailableSlots(avail, [...busy.rows, ...blockedBusy], { from: now, days: 14, minNoticeMinutes: 30 });
    if (!isSlotBookable(days, when)) {
      await client.query('ROLLBACK');
      return { ok: false, status: 422, error: 'That time is no longer available. Choose another slot.', code: 'BOOKING_SLOT_TAKEN' };
    }
    const updatedRes = await client.query<MeetingRow>(
      `UPDATE outreach_meetings
       SET scheduled_at = $2, duration_minutes = $3, timezone = $4,
           ics_sequence = COALESCE(ics_sequence, 0) + 1, reminder_sent_at = NULL,
           confirmation_sent_at = NULL, updated_at = NOW()
       WHERE id = $1::uuid RETURNING *`,
      [current.id, when, avail.slotMinutes, avail.timezone],
    );
    const updated = updatedRes.rows[0];
    await logActivity(client, {
      accountId: current.account_id, workspaceId: current.workspace_id, leadId: current.lead_id,
      actorUserId: null, type: 'meeting.rescheduled',
      detail: `Customer rescheduled meeting “${updated.title}” to ${when.toISOString()}`,
      metadata: { meetingId: current.id, previousScheduledAt: current.scheduled_at, scheduledAt: updated.scheduled_at, icssSequence: updated.ics_sequence },
    });
    await client.query('COMMIT');

    const workspaceName = (current.workspace_name || current.account_name || 'ConvoCX').trim();
    const invite = await sendMeetingInviteEmail(pool, {
      accountId: updated.account_id,
      workspaceId: updated.workspace_id,
      bookingToken: token,
      meeting: updated,
      attendeeName: updated.booked_by_name || 'Guest',
      attendeeEmail: updated.booked_by_email || '',
      rescheduled: true,
      workspaceName,
    });
    if (updated.assigned_to) {
      void sendPushToUsers(pool, [updated.assigned_to], {
        title: 'Meeting rescheduled',
        body: `${updated.booked_by_name || 'Customer'} moved “${updated.title}” to ${when.toISOString()}`,
        url: `/#/growth?meeting=${updated.id}`,
        tag: `meeting-${updated.id}`,
      }).catch(() => 0);
    }
    return {
      ok: true,
      status: 200,
      meeting: {
        id: updated.id,
        title: updated.title,
        scheduled_at: updated.scheduled_at,
        duration_minutes: updated.duration_minutes,
        timezone: updated.timezone,
        status: updated.status,
        agentName: (current.user_name || 'Your host').trim(),
        workspaceName,
        location: updated.location,
        manageToken: updated.manage_token,
        rescheduleUrl: invite.rescheduleUrl,
        emailSent: invite.sent,
      },
    };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    logger.error({ err }, 'Public meeting reschedule failed');
    return { ok: false, status: 500, error: 'Could not change this meeting. Please try again.', code: 'BOOKING_RESCHEDULE_FAILED' };
  } finally {
    client.release();
  }
}

// ── Authenticated meetings ────────────────────────────────────────────
const MEETING_SELECT = `
  SELECT m.*, u.display_name AS assigned_to_name, u.email AS assigned_to_email,
         ct.name AS contact_name, ct.email AS contact_email, ct.phone AS contact_phone,
         l.company_name, l.status AS lead_status
  FROM outreach_meetings m
  LEFT JOIN users u ON u.id = m.assigned_to
  LEFT JOIN contacts ct ON ct.id = m.contact_id
  LEFT JOIN outreach_leads l ON l.id = m.lead_id`;

export async function listMeetings(
  pg: Db,
  opts: { accountId: string; workspaceId: string | null; from?: Date | null; to?: Date | null; assignedTo?: string | null },
): Promise<MeetingRow[]> {
  const { rows } = await pg.query<MeetingRow>(
    `${MEETING_SELECT}
     WHERE m.account_id = $1 AND m.workspace_id IS NOT DISTINCT FROM $2::uuid
       AND ($3::timestamptz IS NULL OR m.scheduled_at >= $3::timestamptz)
       AND ($4::timestamptz IS NULL OR m.scheduled_at <= $4::timestamptz)
       AND ($5::uuid IS NULL OR m.assigned_to = $5::uuid)
     ORDER BY m.scheduled_at ASC, m.created_at ASC
     LIMIT 500`,
    [opts.accountId, opts.workspaceId, opts.from ?? null, opts.to ?? null, opts.assignedTo ?? null],
  );
  return rows;
}

export async function getMeetingDetail(
  pg: Db,
  opts: { accountId: string; workspaceId: string | null; id: string },
): Promise<Record<string, unknown> | null> {
  const meetingRes = await pg.query<MeetingRow>(
    `${MEETING_SELECT}
     WHERE m.id = $1::uuid AND m.account_id = $2 AND m.workspace_id IS NOT DISTINCT FROM $3::uuid
     LIMIT 1`,
    [opts.id, opts.accountId, opts.workspaceId],
  );
  const meeting = meetingRes.rows[0];
  if (!meeting) return null;
  const [contactRes, leadRes, activitiesRes, draftsRes] = await Promise.all([
    meeting.contact_id
      ? pg.query<Record<string, unknown>>(
        'SELECT id, name, email, phone, lifecycle_stage, owner_id, lead_source, additional_attributes, created_at, updated_at FROM contacts WHERE id = $1::uuid AND account_id = $2 LIMIT 1',
        [meeting.contact_id, opts.accountId],
      )
      : Promise.resolve({ rows: [] as Record<string, unknown>[] }),
    meeting.lead_id
      ? pg.query<Record<string, unknown>>('SELECT * FROM outreach_leads WHERE id = $1::uuid AND account_id = $2 LIMIT 1', [meeting.lead_id, opts.accountId])
      : Promise.resolve({ rows: [] as Record<string, unknown>[] }),
    pg.query<Record<string, unknown>>(
      `SELECT id, type, detail, metadata, created_at FROM outreach_activities
       WHERE account_id = $1
         AND (($2::uuid IS NOT NULL AND lead_id = $2::uuid) OR metadata->>'meetingId' = $3)
       ORDER BY created_at DESC LIMIT 25`,
      [opts.accountId, meeting.lead_id, meeting.id],
    ).catch(() => ({ rows: [] as Record<string, unknown>[] })),
    meeting.lead_id
      ? pg.query<Record<string, unknown>>(
        `SELECT id, step, kind, subject, status, sent_at, scheduled_at FROM outreach_drafts
         WHERE lead_id = $1::uuid ORDER BY step ASC`,
        [meeting.lead_id],
      ).catch(() => ({ rows: [] as Record<string, unknown>[] }))
      : Promise.resolve({ rows: [] as Record<string, unknown>[] }),
  ]);
  return {
    meeting,
    contact: contactRes.rows[0] ?? null,
    lead: leadRes.rows[0] ?? null,
    activities: activitiesRes.rows,
    drafts: draftsRes.rows,
  };
}

interface LeadScheduleBrief {
  id: string;
  campaign_id: string;
  contact_id: string | null;
  conversation_id: string | null;
  company_name: string;
  owner_id: string | null;
}

export async function createManualMeeting(
  pg: Db,
  opts: {
    accountId: string; workspaceId: string | null; userId: string;
    input: {
      title?: string; scheduledAt: string; durationMinutes?: number; timezone?: string;
      location?: string; notes?: string; assignedTo?: string; leadId?: string; contactId?: string; conversationId?: string;
    };
  },
): Promise<MeetingRow> {
  const when = parseDate(opts.input.scheduledAt);
  if (!when) throw new MeetingError(422, 'MEETING_INVALID_TIME', 'Enter a valid meeting date/time.');
  if (when.getTime() <= Date.now()) throw new MeetingError(422, 'MEETING_TIME_PAST', 'Meeting time must be in the future.');
  const duration = Math.max(5, Math.min(240, Math.round(Number(opts.input.durationMinutes) || 30)));
  let lead: LeadScheduleBrief | null = null;
  if (opts.input.leadId) {
    const leadRes = await pg.query<LeadScheduleBrief>(
      `SELECT id, campaign_id, contact_id, conversation_id, company_name, owner_id
       FROM outreach_leads WHERE id = $1::uuid AND account_id = $2 AND workspace_id IS NOT DISTINCT FROM $3::uuid LIMIT 1`,
      [opts.input.leadId, opts.accountId, opts.workspaceId],
    );
    lead = leadRes.rows[0] ?? null;
    if (!lead) throw new MeetingError(404, 'MEETING_LEAD_NOT_FOUND', 'Lead not found');
  }
  const conversationId = opts.input.conversationId ?? lead?.conversation_id ?? null;
  if (opts.input.conversationId) {
    const convo = await pg.query<{ id: string }>(
      'SELECT id FROM conversations WHERE id = $1::uuid AND account_id = $2 AND workspace_id IS NOT DISTINCT FROM $3::uuid LIMIT 1',
      [opts.input.conversationId, opts.accountId, opts.workspaceId],
    );
    if (!convo.rows[0]) throw new MeetingError(404, 'MEETING_CONVERSATION_NOT_FOUND', 'Conversation not found');
  }
  if (!lead && conversationId && !opts.input.contactId) {
    try {
      const foundLead = await pg.query<{ id: string }>(
        `SELECT id FROM outreach_leads
         WHERE conversation_id = $1::uuid AND account_id = $2 AND workspace_id IS NOT DISTINCT FROM $3::uuid
         ORDER BY updated_at DESC LIMIT 1`,
        [conversationId, opts.accountId, opts.workspaceId],
      );
      if (foundLead.rows[0]) {
        const leadRes = await pg.query<LeadScheduleBrief>(
          `SELECT id, campaign_id, contact_id, conversation_id, company_name, owner_id
           FROM outreach_leads WHERE id = $1::uuid LIMIT 1`,
          [foundLead.rows[0].id],
        );
        lead = leadRes.rows[0] ?? null;
      }
    } catch { /* lead link is optional */ }
  }
  const contactId = opts.input.contactId ?? lead?.contact_id ?? null;
  let resolvedContactId = contactId;
  if (!resolvedContactId && conversationId) {
    try {
      const { resolveContactForConversation } = await import('./contacts');
      const contact = await resolveContactForConversation(
        pg as unknown as Pool, opts.accountId, opts.workspaceId, conversationId,
      );
      resolvedContactId = contact?.id ?? null;
    } catch { /* contact link is optional */ }
  }
  if (!resolvedContactId && opts.input.contactId) {
    throw new MeetingError(404, 'MEETING_CONTACT_NOT_FOUND', 'Contact not found');
  }
  if (resolvedContactId) {
    const c = await pg.query<{ id: string }>(
      'SELECT id FROM contacts WHERE id = $1::uuid AND account_id = $2 LIMIT 1',
      [resolvedContactId, opts.accountId],
    );
    if (!c.rows[0]) throw new MeetingError(404, 'MEETING_CONTACT_NOT_FOUND', 'Contact not found');
    resolvedContactId = c.rows[0].id;
  }
  const assignedTo = opts.input.assignedTo || lead?.owner_id || opts.userId;
  if (!(await isActiveWorkspaceUser(pg, opts.accountId, opts.workspaceId, assignedTo))) {
    throw new MeetingError(422, 'MEETING_ASSIGNEE_INVALID', 'Choose an active team member for this meeting.');
  }
  const existingCustomerMeeting = await findCustomerMeetingForAgent(pg, {
    accountId: opts.accountId, workspaceId: opts.workspaceId, assignedTo,
    leadId: lead?.id ?? opts.input.leadId ?? null,
    contactId: resolvedContactId,
    conversationId,
  });
  if (existingCustomerMeeting) {
    throw new MeetingError(
      409,
      'MEETING_CUSTOMER_ALREADY_BOOKED',
      `This customer already has a meeting with this agent (${existingCustomerMeeting.title}). Reschedule the existing meeting instead of creating a new one.`,
      { existingMeeting: meetingRowSummary(existingCustomerMeeting) },
    );
  }
  await assertManualMeetingSlotAvailable(pg, {
    accountId: opts.accountId, workspaceId: opts.workspaceId, assignedTo,
    when, durationMinutes: duration,
  });
  const title = (opts.input.title?.trim() || (lead ? `Meeting · ${lead.company_name}` : conversationId ? 'Follow-up meeting' : 'Meeting')).slice(0, 255);
  const timezone = (opts.input.timezone || 'UTC').trim().slice(0, 64);
  const inserted = await pg.query<MeetingRow>(
    `INSERT INTO outreach_meetings (
       account_id, workspace_id, assigned_to, lead_id, contact_id, conversation_id,
       title, scheduled_at, duration_minutes, timezone, status, location, notes, source, created_by
     ) VALUES ($1, $2, $3::uuid, $4::uuid, $5::uuid, $6::uuid, $7, $8, $9, $10, 'scheduled', $11, $12, 'manual', $13::uuid)
     RETURNING *`,
    [
      opts.accountId, opts.workspaceId, assignedTo, lead?.id ?? null, resolvedContactId, conversationId,
      title, when, duration, timezone, opts.input.location?.trim().slice(0, 500) || null,
      opts.input.notes?.trim().slice(0, 5000) || null, opts.userId,
    ],
  );
  const meeting = inserted.rows[0];
  if (lead) {
    await pg.query(
      `UPDATE outreach_leads SET owner_id = COALESCE(owner_id, $2::uuid), last_activity_at = NOW(), updated_at = NOW() WHERE id = $1::uuid`,
      [lead.id, assignedTo],
    ).catch(() => undefined);
  }
  await logActivity(pg, {
    accountId: opts.accountId, workspaceId: opts.workspaceId, campaignId: lead?.campaign_id ?? null,
    leadId: lead?.id ?? null, actorUserId: opts.userId, type: 'meeting.created',
    detail: `Scheduled meeting: ${title} · ${when.toISOString()}`,
    metadata: { meetingId: meeting.id, assignedTo, leadId: lead?.id ?? null, contactId: resolvedContactId, conversationId },
  });
  return meeting;
}

export async function updateMeeting(
  pg: Db,
  opts: {
    accountId: string; workspaceId: string | null; userId: string; id: string;
    input: { title?: string; scheduledAt?: string; durationMinutes?: number; location?: string; notes?: string; status?: string };
  },
): Promise<MeetingRow> {
  const existing = await pg.query<MeetingRow>(
    `SELECT * FROM outreach_meetings WHERE id = $1::uuid AND account_id = $2 AND workspace_id IS NOT DISTINCT FROM $3::uuid LIMIT 1`,
    [opts.id, opts.accountId, opts.workspaceId],
  );
  const current = existing.rows[0];
  if (!current) throw new MeetingError(404, 'MEETING_NOT_FOUND', 'Meeting not found');
  const sets: string[] = ['updated_at = NOW()'];
  const values: unknown[] = [current.id];
  let i = 2;
  let rescheduled = false;
  let nextWhen = new Date(current.scheduled_at);
  let nextDuration = Math.max(5, Math.min(240, Math.round(Number(current.duration_minutes) || 30)));
  if (opts.input.scheduledAt !== undefined) {
    const when = parseDate(opts.input.scheduledAt);
    if (!when) throw new MeetingError(422, 'MEETING_INVALID_TIME', 'Enter a valid meeting date/time.');
    if (opts.input.status === undefined && when.getTime() <= Date.now()) {
      throw new MeetingError(422, 'MEETING_TIME_PAST', 'Meeting time must be in the future.');
    }
    nextWhen = when;
    sets.push(`scheduled_at = $${i++}`); values.push(when);
    sets.push('reminder_sent_at = NULL');
    rescheduled = true;
  }
  if (opts.input.title !== undefined) { sets.push(`title = $${i++}`); values.push(opts.input.title.trim().slice(0, 255) || current.title); }
  if (opts.input.location !== undefined) { sets.push(`location = $${i++}`); values.push(opts.input.location?.trim().slice(0, 500) || null); }
  if (opts.input.notes !== undefined) { sets.push(`notes = $${i++}`); values.push(opts.input.notes?.trim().slice(0, 5000) || null); }
  if (opts.input.durationMinutes !== undefined) {
    nextDuration = Math.max(5, Math.min(240, Math.round(Number(opts.input.durationMinutes) || current.duration_minutes)));
    sets.push(`duration_minutes = $${i++}`); values.push(nextDuration);
  }
  if (current.assigned_to && opts.input.status === undefined
    && (opts.input.scheduledAt !== undefined || opts.input.durationMinutes !== undefined)
    && nextWhen.getTime() > Date.now()) {
    await assertManualMeetingSlotAvailable(pg, {
      accountId: opts.accountId, workspaceId: opts.workspaceId, assignedTo: current.assigned_to,
      when: nextWhen, durationMinutes: nextDuration, excludeMeetingId: current.id,
    });
  }
  if (opts.input.status !== undefined) {
    if (!MEETING_STATUSES.has(opts.input.status)) throw new MeetingError(422, 'MEETING_INVALID_STATUS', 'Invalid meeting status.');
    sets.push(`status = $${i++}`); values.push(opts.input.status);
    if (current.reminder_sent_at && opts.input.status === 'scheduled') sets.push('reminder_sent_at = NULL');
  }
  const { rows } = await pg.query<MeetingRow>(
    `UPDATE outreach_meetings SET ${sets.join(', ')} WHERE id = $1::uuid RETURNING *`,
    values,
  );
  await logActivity(pg, {
    accountId: opts.accountId, workspaceId: opts.workspaceId, actorUserId: opts.userId,
    leadId: current.lead_id, type: rescheduled ? 'meeting.rescheduled' : 'meeting.updated',
    detail: rescheduled
      ? `Rescheduled meeting: ${rows[0].title} · ${new Date(rows[0].scheduled_at).toISOString()}`
      : `Updated meeting: ${rows[0].title}${opts.input.status ? ` (${opts.input.status})` : ''}`,
    metadata: { meetingId: current.id, status: rows[0].status, scheduledAt: rows[0].scheduled_at },
  });
  return rows[0];
}

/** Reassign a meeting + its customer record (contact owner, lead owner,
 *  conversation assignee) to another active workspace member. */
export async function reassignMeeting(
  pg: Db,
  opts: {
    accountId: string; workspaceId: string | null; actorUserId: string; id: string;
    assignedTo: string; reason?: string | null;
  },
): Promise<{ meeting: MeetingRow; leadId: string | null; contactId: string | null; conversationId: string | null }> {
  if (!(await isActiveWorkspaceUser(pg, opts.accountId, opts.workspaceId, opts.assignedTo))) {
    throw new MeetingError(422, 'MEETING_ASSIGNEE_INVALID', 'Choose an active team member for this meeting.');
  }
  const existing = await pg.query<MeetingRow>(
    `SELECT * FROM outreach_meetings WHERE id = $1::uuid AND account_id = $2 AND workspace_id IS NOT DISTINCT FROM $3::uuid LIMIT 1`,
    [opts.id, opts.accountId, opts.workspaceId],
  );
  const current = existing.rows[0];
  if (!current) throw new MeetingError(404, 'MEETING_NOT_FOUND', 'Meeting not found');
  const reassignedWhen = new Date(current.scheduled_at);
  if (current.status === 'scheduled' && !Number.isNaN(reassignedWhen.getTime()) && reassignedWhen.getTime() > Date.now()) {
    await assertManualMeetingSlotAvailable(pg, {
      accountId: opts.accountId, workspaceId: opts.workspaceId, assignedTo: opts.assignedTo,
      when: reassignedWhen, durationMinutes: Number(current.duration_minutes) || 30,
      excludeMeetingId: current.id,
    });
  }
  const updated = await pg.query<MeetingRow>(
    `UPDATE outreach_meetings SET assigned_to = $2::uuid, updated_at = NOW()
     WHERE id = $1::uuid RETURNING *`,
    [current.id, opts.assignedTo],
  );
  const meeting = updated.rows[0];
  let conversationId = current.conversation_id;
  if (current.contact_id) {
    await pg.query(
      `UPDATE contacts SET owner_id = $2::uuid, updated_at = NOW() WHERE id = $1::uuid AND account_id = $3`,
      [current.contact_id, opts.assignedTo, opts.accountId],
    ).catch(() => undefined);
  }
  if (current.lead_id) {
    const leadUp = await pg.query<{ conversation_id: string | null; campaign_id: string }>(
      `UPDATE outreach_leads SET owner_id = $2::uuid, last_activity_at = NOW(), updated_at = NOW()
       WHERE id = $1::uuid RETURNING conversation_id, campaign_id`,
      [current.lead_id, opts.assignedTo],
    ).catch(() => ({ rows: [] as Array<{ conversation_id: string | null; campaign_id: string }> }));
    if (!conversationId) conversationId = leadUp.rows[0]?.conversation_id ?? null;
    if (conversationId) {
      await pg.query(
        'UPDATE conversations SET assigned_to = $2::uuid, updated_at = NOW() WHERE id = $1::uuid AND account_id = $3',
        [conversationId, opts.assignedTo, opts.accountId],
      ).catch(() => undefined);
    }
    await logActivity(pg, {
      accountId: opts.accountId, workspaceId: opts.workspaceId, campaignId: leadUp.rows[0]?.campaign_id ?? null,
      leadId: current.lead_id, actorUserId: opts.actorUserId, type: 'meeting.reassigned',
      detail: `Reassigned meeting “${current.title}” to another agent${opts.reason ? ` — ${opts.reason}` : ''}`,
      metadata: { meetingId: current.id, previousAssignedTo: current.assigned_to, assignedTo: opts.assignedTo, reason: opts.reason ?? null },
    });
  } else {
    await logActivity(pg, {
      accountId: opts.accountId, workspaceId: opts.workspaceId, actorUserId: opts.actorUserId, type: 'meeting.reassigned',
      detail: `Reassigned meeting “${current.title}” to another agent${opts.reason ? ` — ${opts.reason}` : ''}`,
      metadata: { meetingId: current.id, previousAssignedTo: current.assigned_to, assignedTo: opts.assignedTo, reason: opts.reason ?? null },
    });
  }
  return {
    meeting: { ...meeting, assigned_to_name: null } as MeetingRow,
    leadId: current.lead_id,
    contactId: current.contact_id,
    conversationId,
  };
}

/** Reassign a Growth lead/customer (contact + conversation + future meetings). */
export async function reassignLeadOwner(
  pg: Db,
  opts: {
    accountId: string; workspaceId: string | null; actorUserId: string; leadId: string;
    ownerId: string; reassignMeetings?: boolean; reason?: string | null;
  },
): Promise<{ lead: Record<string, unknown>; meetingsMoved: number; contactId: string | null; conversationId: string | null }> {
  if (!(await isActiveWorkspaceUser(pg, opts.accountId, opts.workspaceId, opts.ownerId))) {
    throw new MeetingError(422, 'LEAD_OWNER_INVALID', 'Choose an active team member for this customer.');
  }
  const leadRes = await pg.query<Record<string, unknown> & {
    id: string; campaign_id: string; company_name: string; contact_id: string | null;
    conversation_id: string | null; owner_id: string | null;
  }>(
    `SELECT * FROM outreach_leads WHERE id = $1::uuid AND account_id = $2 AND workspace_id IS NOT DISTINCT FROM $3::uuid LIMIT 1`,
    [opts.leadId, opts.accountId, opts.workspaceId],
  );
  const lead = leadRes.rows[0];
  if (!lead) throw new MeetingError(404, 'LEAD_NOT_FOUND', 'Lead not found');
  const updated = await pg.query<Record<string, unknown>>(
    `UPDATE outreach_leads SET owner_id = $2::uuid, last_activity_at = NOW(), updated_at = NOW()
     WHERE id = $1::uuid RETURNING *`,
    [lead.id, opts.ownerId],
  );
  if (lead.contact_id) {
    await pg.query(
      `UPDATE contacts SET owner_id = $2::uuid, updated_at = NOW() WHERE id = $1::uuid AND account_id = $3`,
      [lead.contact_id, opts.ownerId, opts.accountId],
    ).catch(() => undefined);
  }
  if (lead.conversation_id) {
    await pg.query(
      'UPDATE conversations SET assigned_to = $2::uuid, updated_at = NOW() WHERE id = $1::uuid AND account_id = $3',
      [lead.conversation_id, opts.ownerId, opts.accountId],
    ).catch(() => undefined);
  }
  let meetingsMoved = 0;
  if (opts.reassignMeetings !== false) {
    const moved = await pg.query<{ id: string }>(
      `UPDATE outreach_meetings SET assigned_to = $2::uuid, updated_at = NOW()
       WHERE account_id = $1 AND status = 'scheduled' AND scheduled_at >= NOW()
         AND (lead_id = $3::uuid OR ($4::uuid IS NOT NULL AND contact_id = $4::uuid))
       RETURNING id`,
      [opts.accountId, opts.ownerId, lead.id, lead.contact_id],
    ).catch(() => ({ rows: [] as Array<{ id: string }> }));
    meetingsMoved = moved.rows.length;
  }
  await logActivity(pg, {
    accountId: opts.accountId, workspaceId: opts.workspaceId, campaignId: lead.campaign_id,
    leadId: lead.id, actorUserId: opts.actorUserId, type: 'lead.reassigned',
    detail: `Reassigned ${lead.company_name} to another agent${meetingsMoved ? ` · moved ${meetingsMoved} meeting${meetingsMoved === 1 ? '' : 's'}` : ''}${opts.reason ? ` — ${opts.reason}` : ''}`,
    metadata: { previousOwnerId: lead.owner_id, ownerId: opts.ownerId, meetingsMoved, reason: opts.reason ?? null },
  });
  return {
    lead: updated.rows[0] ?? { ...lead, owner_id: opts.ownerId },
    meetingsMoved,
    contactId: lead.contact_id,
    conversationId: lead.conversation_id,
  };
}

export async function listUpcomingMeetings(
  pg: Db,
  opts: { accountId: string; workspaceId: string | null; userId: string; windowMinutes?: number },
): Promise<MeetingRow[]> {
  const minutes = Math.max(5, Math.min(120, Math.floor(Number(opts.windowMinutes) || 30)));
  const { rows } = await pg.query<MeetingRow>(
    `${MEETING_SELECT}
     WHERE m.account_id = $1 AND m.workspace_id IS NOT DISTINCT FROM $2::uuid
       AND m.assigned_to = $3::uuid AND m.status = 'scheduled'
       AND m.scheduled_at >= NOW() - INTERVAL '30 minutes'
       AND m.scheduled_at <= NOW() + ($4 || ' minutes')::interval
     ORDER BY m.scheduled_at ASC LIMIT 20`,
    [opts.accountId, opts.workspaceId, opts.userId, String(minutes)],
  );
  return rows;
}

/** Reminder worker: notify assigned agent ~10 minutes before start (or while
 *  just starting) and write an in-app activity so the prep view is pullable. */
export async function processMeetingReminders(
  pg: Pool,
  opts: { now?: Date } = {},
): Promise<{ due: number; reminded: number; pushSent: number }> {
  const now = opts.now ?? new Date();
  const dueRes = await pg.query<{
    id: string; account_id: string; workspace_id: string | null; assigned_to: string | null;
    lead_id: string | null; campaign_id: string | null; title: string; scheduled_at: string;
    duration_minutes: number; timezone: string; customer_name: string | null;
  }>(
    `SELECT m.id, m.account_id, m.workspace_id, m.assigned_to, m.lead_id, l.campaign_id,
            m.title, m.scheduled_at, m.duration_minutes, m.timezone,
            COALESCE(ct.name, l.contact_name, l.company_name, m.booked_by_name, 'Customer') AS customer_name
     FROM outreach_meetings m
     LEFT JOIN contacts ct ON ct.id = m.contact_id
     LEFT JOIN outreach_leads l ON l.id = m.lead_id
     WHERE m.status = 'scheduled' AND m.reminder_sent_at IS NULL
       AND m.scheduled_at <= $1::timestamptz + INTERVAL '10 minutes'
       AND m.scheduled_at >= $1::timestamptz - INTERVAL '30 minutes'
     ORDER BY m.scheduled_at ASC
     LIMIT 100`,
    [now],
  );
  let reminded = 0;
  let pushSent = 0;
  for (const row of dueRes.rows) {
    const claim = await pg.query<{ id: string }>(
      `UPDATE outreach_meetings SET reminder_sent_at = $2, updated_at = NOW()
       WHERE id = $1::uuid AND reminder_sent_at IS NULL RETURNING id`,
      [row.id, now],
    );
    if (!claim.rows[0]) continue;
    reminded += 1;
    const when = new Date(row.scheduled_at);
    await logActivity(pg, {
      accountId: row.account_id, workspaceId: row.workspace_id, campaignId: row.campaign_id,
      leadId: row.lead_id, actorUserId: null, type: 'meeting.reminder',
      detail: `Meeting starting: ${row.title} · ${when.toISOString()} — open customer record before calling or messaging`,
      metadata: { meetingId: row.id, scheduledAt: row.scheduled_at, customerName: row.customer_name },
    });
    if (row.assigned_to) {
      pushSent += await sendPushToUsers(pg, [row.assigned_to], {
        title: 'Meeting starting soon',
        body: `${row.customer_name || row.title} — ${when.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}. Open the customer record before calling or messaging.`,
        url: `/#/growth?meeting=${row.id}`,
        tag: `meeting-${row.id}`,
      }).catch(() => 0);
    }
  }
  return { due: dueRes.rows.length, reminded, pushSent };
}
