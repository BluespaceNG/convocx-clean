/**
 * Growth Agent Phase 3A — follow-up scheduling helpers.
 *
 * Campaigns carry a timezone, weekday send window and auto follow-up delay.
 * Drafts can be manually scheduled (calendar) or auto-scheduled after the
 * previous email is sent when campaign.auto_followups is on. Everything works
 * on UTC instants in the database; wall-clock windows are evaluated in the
 * campaign timezone using Intl (no extra date dependency).
 */
import type { Db } from './conversations';
import { logger } from '../config/logger';

export interface CampaignSchedule {
  timezone: string;
  sendWindowStart: string;
  sendWindowEnd: string;
  sendDays: number[];
  followUpDelayDays: number;
  autoFollowups: boolean;
}

export const DEFAULT_CAMPAIGN_SCHEDULE: CampaignSchedule = {
  timezone: 'UTC',
  sendWindowStart: '09:00',
  sendWindowEnd: '17:00',
  sendDays: [1, 2, 3, 4, 5],
  followUpDelayDays: 3,
  autoFollowups: false,
};

export interface CampaignScheduleRow {
  id: string;
  timezone?: string | null;
  send_window_start?: string | null;
  send_window_end?: string | null;
  send_days?: number[] | null;
  follow_up_delay_days?: number | null;
  auto_followups?: boolean | null;
}

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;

export function normalizeTimeHHMM(value: unknown, fallback: string): string {
  const raw = typeof value === 'string' ? value.trim() : '';
  return TIME_RE.test(raw) ? raw : fallback;
}

export function isValidTimezone(value: unknown): boolean {
  if (typeof value !== 'string' || !value.trim()) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value.trim() }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

export function normalizeTimezone(value: unknown, fallback = 'UTC'): string {
  const raw = typeof value === 'string' ? value.trim() : '';
  return raw && isValidTimezone(raw) ? raw : fallback;
}

export function normalizeSendDays(value: unknown, fallback: number[] = [1, 2, 3, 4, 5]): number[] {
  if (!Array.isArray(value)) return [...fallback];
  const days = Array.from(new Set(
    value
      .map((d) => Number(d))
      .filter((d) => Number.isInteger(d) && d >= 1 && d <= 7),
  )).sort((a, b) => a - b);
  return days.length ? days : [...fallback];
}

export function normalizeFollowUpDelayDays(value: unknown, fallback = 3): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(60, Math.round(n)));
}

export function normalizeCampaignSchedule(row: CampaignScheduleRow | Record<string, unknown> | null | undefined): CampaignSchedule {
  const r = (row ?? {}) as Record<string, unknown>;
  const start = normalizeTimeHHMM(r.send_window_start ?? r.sendWindowStart, DEFAULT_CAMPAIGN_SCHEDULE.sendWindowStart);
  const end = normalizeTimeHHMM(r.send_window_end ?? r.sendWindowEnd, DEFAULT_CAMPAIGN_SCHEDULE.sendWindowEnd);
  // A window must end after it begins; otherwise fall back to defaults.
  const validWindow = timeToMinutes(end) > timeToMinutes(start);
  return {
    timezone: normalizeTimezone(r.timezone, DEFAULT_CAMPAIGN_SCHEDULE.timezone),
    sendWindowStart: validWindow ? start : DEFAULT_CAMPAIGN_SCHEDULE.sendWindowStart,
    sendWindowEnd: validWindow ? end : DEFAULT_CAMPAIGN_SCHEDULE.sendWindowEnd,
    sendDays: normalizeSendDays(r.send_days ?? r.sendDays, DEFAULT_CAMPAIGN_SCHEDULE.sendDays),
    followUpDelayDays: normalizeFollowUpDelayDays(r.follow_up_delay_days ?? r.followUpDelayDays, DEFAULT_CAMPAIGN_SCHEDULE.followUpDelayDays),
    autoFollowups: (r.auto_followups ?? r.autoFollowups) === true,
  };
}

export function scheduleFromCampaignRow(row: CampaignScheduleRow | Record<string, unknown> | null | undefined): CampaignSchedule {
  return normalizeCampaignSchedule(row);
}

function timeToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

export interface ZonedParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  isoWeekday: number; // 1=Mon .. 7=Sun
}

const ISO_DAY: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };

/** Wall-clock parts of an instant in a given IANA timezone. */
export function zonedParts(date: Date, timezone: string): ZonedParts {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: normalizeTimezone(timezone),
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
    hourCycle: 'h23', weekday: 'short',
  });
  const parts = fmt.formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  const hour = Number(get('hour')) % 24;
  return {
    year: Number(get('year')),
    month: Number(get('month')),
    day: Number(get('day')),
    hour,
    minute: Number(get('minute')),
    second: Number(get('second')),
    isoWeekday: ISO_DAY[get('weekday')] ?? 1,
  };
}

/** Convert a wall-clock date/time in a timezone to the corresponding UTC Date. */
export function zonedTimeToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timezone: string,
): Date {
  const tz = normalizeTimezone(timezone);
  const base = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  if (tz === 'UTC') return new Date(base);
  let offset = 0;
  for (let i = 0; i < 3; i += 1) {
    const observed = zonedParts(new Date(base - offset), tz);
    const wall = Date.UTC(observed.year, observed.month - 1, observed.day, observed.hour, observed.minute, 0, 0);
    const next = wall - base;
    if (next === offset) break;
    offset = next;
  }
  return new Date(base - offset);
}

function nextLocalDayStart(parts: ZonedParts, timezone: string, startHour: number, startMinute: number): Date {
  const rollover = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + 1, 12, 0, 0));
  return zonedTimeToUtc(
    rollover.getUTCFullYear(), rollover.getUTCMonth() + 1, rollover.getUTCDate(),
    startHour, startMinute, timezone,
  );
}

/**
 * Compute the next send instant at/after `from + delayDays`, clamped into the
 * campaign's allowed weekdays and send window in the campaign timezone.
 */
export function nextAutoFollowUpAt(opts: {
  from?: Date;
  delayDays: number;
  schedule: CampaignSchedule;
}): Date {
  const schedule = normalizeCampaignSchedule(opts.schedule as unknown as Record<string, unknown>);
  const from = opts.from ?? new Date();
  const delayDays = normalizeFollowUpDelayDays(opts.delayDays, 0);
  const [startHour, startMinute] = schedule.sendWindowStart.split(':').map(Number);
  const [endHour, endMinute] = schedule.sendWindowEnd.split(':').map(Number);
  const startMinutes = startHour * 60 + startMinute;
  const endMinutes = endHour * 60 + endMinute;
  let candidate = new Date(from.getTime() + delayDays * 86_400_000);

  for (let attempt = 0; attempt < 21; attempt += 1) {
    const p = zonedParts(candidate, schedule.timezone);
    if (!schedule.sendDays.includes(p.isoWeekday)) {
      candidate = nextLocalDayStart(p, schedule.timezone, startHour, startMinute);
      continue;
    }
    const minutes = p.hour * 60 + p.minute;
    if (minutes < startMinutes) {
      return zonedTimeToUtc(p.year, p.month, p.day, startHour, startMinute, schedule.timezone);
    }
    if (minutes >= endMinutes) {
      candidate = nextLocalDayStart(p, schedule.timezone, startHour, startMinute);
      continue;
    }
    return candidate;
  }
  // Extremely defensive: if no day matched (bad config), return candidate.
  return candidate;
}

export function weekdayLabel(isoWeekday: number): string {
  return WEEKDAYS[Math.max(1, Math.min(7, isoWeekday)) - 1];
}

interface LeadScheduleContext {
  id: string;
  account_id: string;
  workspace_id: string | null;
  campaign_id: string;
  company_name: string;
  status: string;
}

interface DraftScheduleRow {
  id: string;
  lead_id: string;
  step: number;
  status: string;
  scheduled_at?: string | null;
}

/**
 * After a draft is sent, auto-schedule the next approved draft when the
 * campaign has auto_followups enabled (human already approved the sequence).
 * Never overrides a manually scheduled time, and stops for closed leads.
 */
export async function autoScheduleNextFollowUp(
  pg: Db,
  opts: { lead: LeadScheduleContext; draft: DraftScheduleRow; userId: string | null },
): Promise<Record<string, unknown> | null> {
  try {
    if (!['approved', 'contacted'].includes(opts.lead.status)) return null;
    const campRes = await pg.query<CampaignScheduleRow>(
      `SELECT id, timezone, send_window_start, send_window_end, send_days, follow_up_delay_days, auto_followups
       FROM outreach_campaigns
       WHERE id = $1 AND account_id = $2 AND workspace_id IS NOT DISTINCT FROM $3::uuid LIMIT 1`,
      [opts.lead.campaign_id, opts.lead.account_id, opts.lead.workspace_id],
    );
    const campaign = campRes.rows[0];
    if (!campaign || campaign.auto_followups !== true) return null;
    const nextRes = await pg.query<DraftScheduleRow>(
      `SELECT id, lead_id, step, status, scheduled_at
       FROM outreach_drafts
       WHERE lead_id = $1 AND step > $2 AND status = 'approved'
       ORDER BY step ASC LIMIT 1`,
      [opts.lead.id, opts.draft.step],
    );
    const next = nextRes.rows[0];
    if (!next || next.scheduled_at) return null;
    const schedule = scheduleFromCampaignRow(campaign);
    const scheduledAt = nextAutoFollowUpAt({
      from: new Date(),
      delayDays: schedule.followUpDelayDays,
      schedule,
    });
    const updated = await pg.query<Record<string, unknown>>(
      `UPDATE outreach_drafts SET
         scheduled_at = $2,
         scheduled_by = $3::uuid,
         schedule_error = NULL,
         schedule_attempts = 0,
         schedule_lock_until = NULL,
         updated_at = NOW()
       WHERE id = $1 AND scheduled_at IS NULL RETURNING *`,
      [next.id, scheduledAt, opts.userId],
    );
    if (!updated.rows[0]) return null;
    await pg.query(
      `INSERT INTO outreach_activities (account_id, workspace_id, campaign_id, lead_id, actor_user_id, type, detail, metadata)
       VALUES ($1, $2, $3, $4, $5, 'draft.scheduled', $6, $7::jsonb)`,
      [
        opts.lead.account_id, opts.lead.workspace_id, opts.lead.campaign_id, opts.lead.id, opts.userId,
        `Auto-scheduled Email ${next.step} for ${opts.lead.company_name} · ${scheduledAt.toISOString()}`.slice(0, 500),
        JSON.stringify({
          draftId: next.id, step: next.step, scheduledAt: scheduledAt.toISOString(),
          auto: true, timezone: schedule.timezone, delayDays: schedule.followUpDelayDays,
        }),
      ],
    ).catch(() => undefined);
    return updated.rows[0] ?? null;
  } catch (err) {
    logger.warn({ err, leadId: opts.lead.id, draftId: opts.draft.id }, 'Auto follow-up scheduling failed');
    return null;
  }
}
