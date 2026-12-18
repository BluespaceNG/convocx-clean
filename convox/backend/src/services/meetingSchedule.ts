/**
 * Growth Phase 3B — booking availability maths.
 *
 * Generates bookable slots for an agent's availability window in their
 * timezone, respecting weekday availability, minimum notice and existing
 * scheduled meetings (no overlaps). Reuses the Phase 3A Intl timezone helpers.
 */
import {
  normalizeSendDays,
  normalizeTimeHHMM,
  normalizeTimezone,
  zonedParts,
  zonedTimeToUtc,
} from './outreachSchedule';

export interface BookingAvailability {
  timezone: string;
  availDays: number[];
  windowStart: string;
  windowEnd: string;
  slotMinutes: number;
}

export interface BusyMeeting {
  scheduled_at: string;
  duration_minutes: number;
}

export interface AvailableSlot {
  start: string;
  label: string;
}

export interface AvailableDay {
  date: string;
  label: string;
  slots: AvailableSlot[];
}

export function normalizeBookingAvailability(input: unknown): BookingAvailability {
  const src = (input && typeof input === 'object' && !Array.isArray(input) ? input : {}) as Record<string, unknown>;
  const start = normalizeTimeHHMM(src.window_start ?? src.windowStart, '09:00');
  const end = normalizeTimeHHMM(src.window_end ?? src.windowEnd, '17:00');
  const toMin = (t: string) => { const [h, m] = t.split(':').map(Number); return (h || 0) * 60 + (m || 0); };
  const validWindow = toMin(end) > toMin(start);
  const rawSlot = Number(src.slot_minutes ?? src.slotMinutes ?? 30);
  const slotMinutes = Number.isFinite(rawSlot) ? Math.max(10, Math.min(240, Math.round(rawSlot))) : 30;
  return {
    timezone: normalizeTimezone(src.timezone, 'UTC'),
    availDays: normalizeSendDays(src.avail_days ?? src.availDays, [1, 2, 3, 4, 5]),
    windowStart: validWindow ? start : '09:00',
    windowEnd: validWindow ? end : '17:00',
    slotMinutes,
  };
}

function isoWeekdayFromYmd(year: number, month: number, day: number): number {
  const dow = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return dow === 0 ? 7 : dow;
}

/**
 * List available days/slots for the next `days` calendar days starting from
 * the local date of `from` in the availability timezone.
 */
export function listAvailableSlots(
  availabilityInput: unknown,
  busy: BusyMeeting[],
  opts: { from?: Date; days?: number; minNoticeMinutes?: number; maxSlotsPerDay?: number } = {},
): AvailableDay[] {
  const avail = normalizeBookingAvailability(availabilityInput);
  const from = opts.from ?? new Date();
  const minNotice = Math.max(0, Number(opts.minNoticeMinutes ?? 30));
  const minStartMs = from.getTime() + minNotice * 60_000;
  const horizonDays = Math.max(1, Math.min(60, Math.floor(Number(opts.days ?? 14) || 14)));
  const maxSlotsPerDay = Math.max(1, Math.min(64, Math.floor(Number(opts.maxSlotsPerDay ?? 24) || 24)));
  const [startH, startM] = avail.windowStart.split(':').map(Number);
  const [endH, endM] = avail.windowEnd.split(':').map(Number);
  const startMinutes = startH * 60 + startM;
  const endMinutes = endH * 60 + endM;
  const busyIntervals = busy.map((m) => {
    const startMs = new Date(m.scheduled_at).getTime();
    return { start: startMs, end: startMs + (Number(m.duration_minutes) || 30) * 60_000 };
  });
  const localToday = zonedParts(from, avail.timezone);
  const baseUtc = Date.UTC(localToday.year, localToday.month - 1, localToday.day);
  const timeFmt = new Intl.DateTimeFormat('en-GB', {
    timeZone: avail.timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  });
  const dayFmt = new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric',
  });
  const days: AvailableDay[] = [];
  for (let offset = 0; offset < horizonDays; offset += 1) {
    const localDate = new Date(baseUtc + offset * 86_400_000);
    const year = localDate.getUTCFullYear();
    const month = localDate.getUTCMonth() + 1;
    const day = localDate.getUTCDate();
    if (!avail.availDays.includes(isoWeekdayFromYmd(year, month, day))) continue;
    const slots: AvailableSlot[] = [];
    for (let minute = startMinutes; minute + avail.slotMinutes <= endMinutes; minute += avail.slotMinutes) {
      const hour = Math.floor(minute / 60);
      const min = minute % 60;
      const startDate = zonedTimeToUtc(year, month, day, hour, min, avail.timezone);
      const startMs = startDate.getTime();
      if (startMs < minStartMs) continue;
      const endMs = startMs + avail.slotMinutes * 60_000;
      if (busyIntervals.some((b) => startMs < b.end && endMs > b.start)) continue;
      slots.push({ start: startDate.toISOString(), label: timeFmt.format(startDate) });
      if (slots.length >= maxSlotsPerDay) break;
    }
    if (slots.length > 0) {
      days.push({
        date: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
        label: dayFmt.format(localDate),
        slots,
      });
    }
  }
  return days;
}

export function isSlotBookable(slots: AvailableDay[], scheduledAt: Date): boolean {
  const iso = scheduledAt.toISOString();
  return slots.some((day) => day.slots.some((slot) => slot.start === iso));
}
