/**
 * Office hours + per-channel auto-replies.
 *
 * Office hours live in workspace_settings ('officeHours'):
 *   { timezone: 'Africa/Lagos', days: { '1': {enabled, open:'09:00', close:'18:00'}, ... } }
 * Day keys follow JS getDay() (0=Sunday … 6=Saturday) in the configured
 * timezone. Unset config = always "within hours" (auto-replies stay off
 * unless a channel explicitly enables them AND hours are configured).
 *
 * Auto-reply config lives on the channel:
 *   platform_metadata.autoReply = { enabled: true, message: '…' }
 * Sent only outside office hours, throttled to one per conversation per
 * 4 hours, and stamped metadata.autoReply = true so agent response-time /
 * needs-reply accounting can exclude it (it is a mailbox message, not an
 * agent reply — customer chats outside office hours must not count
 * against agent response metrics).
 */
import type { Pool } from 'pg';

export interface OfficeDay { enabled: boolean; open: string; close: string }
export interface OfficeHoursConfig {
  timezone: string;
  days: Record<string, OfficeDay>;
}

export const DEFAULT_OFFICE_HOURS: OfficeHoursConfig = {
  timezone: 'Africa/Lagos',
  days: {
    '0': { enabled: false, open: '09:00', close: '18:00' },
    '1': { enabled: true, open: '09:00', close: '18:00' },
    '2': { enabled: true, open: '09:00', close: '18:00' },
    '3': { enabled: true, open: '09:00', close: '18:00' },
    '4': { enabled: true, open: '09:00', close: '18:00' },
    '5': { enabled: true, open: '09:00', close: '18:00' },
    '6': { enabled: false, open: '09:00', close: '18:00' },
  },
};

export interface OfficeHoursState {
  configured: boolean;
  within: boolean;
  dayKey: string;
  localTime: string;
  timezone: string;
}

/** Pure evaluator (exported for tests): is `now` inside configured hours? */
export function officeHoursState(cfg: OfficeHoursConfig | null | undefined, now = new Date()): OfficeHoursState {
  if (!cfg) return { configured: false, within: true, dayKey: '', localTime: '', timezone: 'UTC' };
  const tz = cfg.timezone || 'Africa/Lagos';
  let weekday = '';
  let localTime = '';
  try {
    const fmt = new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
    const parts = Object.fromEntries(fmt.formatToParts(now).map((p) => [p.type, p.value]));
    weekday = parts.weekday ?? '';
    localTime = `${parts.hour ?? '00'}:${parts.minute ?? '00'}`;
  } catch {
    return { configured: true, within: true, dayKey: '', localTime: '', timezone: tz };
  }
  const keyByWeekday: Record<string, string> = { Sun: '0', Mon: '1', Tue: '2', Wed: '3', Thu: '4', Fri: '5', Sat: '6' };
  const dayKey = keyByWeekday[weekday] ?? '';
  const day = cfg.days?.[dayKey];
  if (!day?.enabled) return { configured: true, within: false, dayKey, localTime, timezone: tz };
  const within = localTime >= day.open && localTime < day.close;
  return { configured: true, within, dayKey, localTime, timezone: tz };
}

export async function getOfficeHours(pg: Pool, workspaceId: string | null): Promise<OfficeHoursConfig | null> {
  if (!workspaceId) return null;
  try {
    const { rows } = await pg.query<{ value: unknown }>(
      "SELECT value FROM workspace_settings WHERE workspace_id = $1 AND key = 'officeHours' LIMIT 1",
      [workspaceId],
    );
    const stored = rows[0]?.value;
    const raw = (typeof stored === 'string' ? (() => { try { return JSON.parse(stored); } catch { return null; } })() : stored) as OfficeHoursConfig | null;
    if (!raw || typeof raw !== 'object') return null;
    return {
      timezone: typeof raw.timezone === 'string' && raw.timezone ? raw.timezone : 'Africa/Lagos',
      days: { ...DEFAULT_OFFICE_HOURS.days, ...(raw.days ?? {}) },
    };
  } catch {
    return null;
  }
}
