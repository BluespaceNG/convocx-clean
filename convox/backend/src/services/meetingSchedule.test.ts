import { describe, it, expect } from 'vitest';
import {
  isSlotBookable,
  listAvailableSlots,
  normalizeBookingAvailability,
} from './meetingSchedule';

describe('meeting booking availability', () => {
  const avail = {
    timezone: 'Africa/Lagos',
    avail_days: [1, 2, 3, 4, 5],
    window_start: '09:00',
    window_end: '11:00',
    slot_minutes: 30,
  };

  it('normalizes availability and falls back safely', () => {
    expect(normalizeBookingAvailability(avail)).toEqual({
      timezone: 'Africa/Lagos', availDays: [1, 2, 3, 4, 5],
      windowStart: '09:00', windowEnd: '11:00', slotMinutes: 30,
    });
    const fixed = normalizeBookingAvailability({ timezone: 'Mars/Olympus', window_start: '12:00', window_end: '09:00', slot_minutes: 999 });
    expect(fixed.timezone).toBe('UTC');
    expect(fixed.windowStart).toBe('09:00');
    expect(fixed.windowEnd).toBe('17:00');
    expect(fixed.slotMinutes).toBe(240);
  });

  it('lists weekday slots in the agent timezone, skipping weekends and busy overlap', () => {
    // 2026-12-18 is Friday. 08:00Z = 09:00 Lagos (UTC+1).
    const from = new Date('2026-12-18T08:00:00Z');
    const busy = [{ scheduled_at: '2026-12-18T08:30:00.000Z', duration_minutes: 30 }]; // 09:30 Lagos
    const days = listAvailableSlots(avail, busy, { from, days: 4, minNoticeMinutes: 0 });
    expect(days.map((d) => d.date)).toEqual(['2026-12-18', '2026-12-21']);
    expect(days[0].label).toContain('Fri');
    expect(days[0].slots.map((s) => s.label)).toEqual(['09:00', '10:00', '10:30']);
    // Monday 21 Dec 09:00 Lagos = 08:00Z
    expect(days[1].slots[0].start).toBe('2026-12-21T08:00:00.000Z');
    expect(isSlotBookable(days, new Date('2026-12-18T09:00:00Z'))).toBe(true);
    expect(isSlotBookable(days, new Date('2026-12-18T08:30:00Z'))).toBe(false);
  });

  it('honours minimum notice and returns no slots when all are too soon', () => {
    const from = new Date('2026-12-18T08:50:00Z'); // 09:50 Lagos
    const days = listAvailableSlots(avail, [], { from, days: 1, minNoticeMinutes: 60 });
    expect(days).toHaveLength(0);
    const days30 = listAvailableSlots(avail, [], { from, days: 1, minNoticeMinutes: 30 });
    expect(days30[0].slots.map((s) => s.label)).toEqual(['10:30']);
  });

  it('caps slots per day', () => {
    const days = listAvailableSlots({ ...avail, window_start: '08:00', window_end: '17:00', slot_minutes: 15 }, [], {
      from: new Date('2026-12-18T07:00:00Z'), days: 1, minNoticeMinutes: 0, maxSlotsPerDay: 5,
    });
    expect(days[0].slots).toHaveLength(5);
  });
});
