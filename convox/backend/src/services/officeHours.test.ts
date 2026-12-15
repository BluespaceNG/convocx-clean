import { describe, it, expect } from 'vitest';
import { officeHoursState, DEFAULT_OFFICE_HOURS } from './officeHours';

describe('officeHoursState', () => {
  it('unconfigured means always within (no auto-reply)', () => {
    const s = officeHoursState(null, new Date('2026-12-14T03:00:00Z')); // Mon 03:00 UTC
    expect(s.configured).toBe(false);
    expect(s.within).toBe(true);
  });

  it('weekday daytime in Lagos is within; night is outside', () => {
    // 2026-12-14 is a Monday. 08:00Z = 09:00 Lagos (within 09-18), 20:00Z = 21:00 Lagos (outside).
    const cfg = { ...DEFAULT_OFFICE_HOURS, timezone: 'Africa/Lagos' };
    expect(officeHoursState(cfg, new Date('2026-12-14T08:00:00Z')).within).toBe(true);
    const night = officeHoursState(cfg, new Date('2026-12-14T20:00:00Z'));
    expect(night.within).toBe(false);
    expect(night.dayKey).toBe('1');
  });

  it('weekend closed day is outside even midday', () => {
    // 2026-12-12 is a Saturday.
    const cfg = { ...DEFAULT_OFFICE_HOURS, timezone: 'Africa/Lagos' };
    const s = officeHoursState(cfg, new Date('2026-12-12T10:00:00Z'));
    expect(s.within).toBe(false);
    expect(s.dayKey).toBe('6');
  });
});
