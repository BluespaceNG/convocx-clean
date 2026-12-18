import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  DEFAULT_CAMPAIGN_SCHEDULE,
  autoScheduleNextFollowUp,
  isValidTimezone,
  nextAutoFollowUpAt,
  normalizeCampaignSchedule,
  normalizeSendDays,
  normalizeTimeHHMM,
  scheduleFromCampaignRow,
  zonedParts,
  zonedTimeToUtc,
} from './outreachSchedule';

afterEach(() => {
  vi.useRealTimers();
});

describe('campaign schedule normalization', () => {
  it('normalizes window, days, timezone and delay safely', () => {
    expect(isValidTimezone('Africa/Lagos')).toBe(true);
    expect(isValidTimezone('Mars/Olympus')).toBe(false);
    expect(normalizeTimeHHMM('8:00', '09:00')).toBe('09:00');
    expect(normalizeTimeHHMM('08:30', '09:00')).toBe('08:30');
    expect(normalizeSendDays([5, 1, 1, 9, 0])).toEqual([1, 5]);
    expect(normalizeSendDays([])).toEqual([1, 2, 3, 4, 5]);
    expect(normalizeCampaignSchedule({
      timezone: 'Africa/Lagos', send_window_start: '08:00', send_window_end: '16:30',
      send_days: [1, 2, 3, 4], follow_up_delay_days: 5, auto_followups: true,
    })).toEqual({
      timezone: 'Africa/Lagos', sendWindowStart: '08:00', sendWindowEnd: '16:30',
      sendDays: [1, 2, 3, 4], followUpDelayDays: 5, autoFollowups: true,
    });
    expect(normalizeCampaignSchedule({ send_window_start: '17:00', send_window_end: '09:00' })).toEqual(DEFAULT_CAMPAIGN_SCHEDULE);
    expect(normalizeCampaignSchedule(null)).toEqual(DEFAULT_CAMPAIGN_SCHEDULE);
  });

  it('reads campaign rows and camelCase schedule objects', () => {
    expect(scheduleFromCampaignRow({ id: 'c1', timezone: 'Europe/London' }).timezone).toBe('Europe/London');
    const fromCamel = normalizeCampaignSchedule({
      timezone: 'Africa/Lagos', sendWindowStart: '10:00', sendWindowEnd: '15:00',
      sendDays: [1, 2], followUpDelayDays: 2, autoFollowups: true,
    });
    expect(fromCamel.sendWindowStart).toBe('10:00');
    expect(fromCamel.sendDays).toEqual([1, 2]);
    expect(fromCamel.autoFollowups).toBe(true);
  });
});

describe('timezone conversion', () => {
  it('reads wall-clock parts in a timezone', () => {
    const p = zonedParts(new Date('2026-12-18T10:00:00Z'), 'Africa/Lagos');
    expect(p).toMatchObject({ year: 2026, month: 12, day: 18, hour: 11, minute: 0, isoWeekday: 5 });
  });
  it('converts wall-clock time to UTC across offsets', () => {
    expect(zonedTimeToUtc(2026, 12, 18, 9, 0, 'Africa/Lagos').toISOString()).toBe('2026-12-18T08:00:00.000Z');
    expect(zonedTimeToUtc(2026, 7, 6, 9, 0, 'Europe/London').toISOString()).toBe('2026-07-06T08:00:00.000Z');
    expect(zonedTimeToUtc(2026, 12, 21, 9, 0, 'Europe/London').toISOString()).toBe('2026-12-21T09:00:00.000Z');
  });
});

describe('nextAutoFollowUpAt', () => {
  const schedule = {
    timezone: 'Africa/Lagos', sendWindowStart: '09:00', sendWindowEnd: '17:00',
    sendDays: [1, 2, 3, 4, 5], followUpDelayDays: 3, autoFollowups: true,
  };

  it('rolls weekend follow-ups into Monday at window start in Lagos time', () => {
    // Friday 10:00 UTC + 1 day = Saturday -> next allowed weekday Monday 09:00 Lagos (08:00Z)
    const next = nextAutoFollowUpAt({ from: new Date('2026-12-18T10:00:00Z'), delayDays: 1, schedule });
    expect(next.toISOString()).toBe('2026-12-21T08:00:00.000Z');
  });

  it('keeps in-window weekdays unchanged after delay', () => {
    const next = nextAutoFollowUpAt({ from: new Date('2026-12-14T10:00:00Z'), delayDays: 3, schedule });
    expect(next.toISOString()).toBe('2026-12-17T10:00:00.000Z');
  });

  it('clamps before-window starts and after-window endings', () => {
    const early = nextAutoFollowUpAt({
      from: new Date('2026-12-14T07:00:00Z'), delayDays: 0,
      schedule: { ...schedule, timezone: 'UTC' },
    });
    expect(early.toISOString()).toBe('2026-12-14T09:00:00.000Z');
    const late = nextAutoFollowUpAt({
      from: new Date('2026-12-18T18:00:00Z'), delayDays: 0,
      schedule: { ...schedule, timezone: 'UTC', sendWindowStart: '09:00', sendWindowEnd: '17:00' },
    });
    expect(late.toISOString()).toBe('2026-12-21T09:00:00.000Z');
  });
});

describe('autoScheduleNextFollowUp', () => {
  it('auto-schedules the next approved step when campaign auto_followups is on', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-18T10:00:00Z'));
    const calls: Array<{ sql: string; params: unknown[] }> = [];
    const pg = {
      query: vi.fn(async (sql: string, params: unknown[] = []) => {
        calls.push({ sql, params });
        if (sql.includes('FROM outreach_campaigns')) {
          return { rows: [{ id: 'camp-1', timezone: 'UTC', send_window_start: '09:00', send_window_end: '17:00', send_days: [1, 2, 3, 4, 5], follow_up_delay_days: 3, auto_followups: true }] };
        }
        if (sql.includes('FROM outreach_drafts') && sql.includes('step > $2')) return { rows: [{ id: 'draft-2', lead_id: 'lead-1', step: 2, status: 'approved', scheduled_at: null }] };
        if (sql.includes('UPDATE outreach_drafts SET') && sql.includes('scheduled_at = $2')) return { rows: [{ id: 'draft-2', scheduled_at: '2026-12-21T10:00:00.000Z' }] };
        return { rows: [] };
      }),
    };
    const res = await autoScheduleNextFollowUp(pg as never, {
      lead: { id: 'lead-1', account_id: 'acct-1', workspace_id: 'ws-1', campaign_id: 'camp-1', company_name: 'Harbor Physio', status: 'contacted' },
      draft: { id: 'draft-1', lead_id: 'lead-1', step: 1, status: 'sent' },
      userId: 'user-1',
    });
    expect(res).toMatchObject({ id: 'draft-2' });
    const update = calls.find((c) => c.sql.includes('scheduled_at = $2') && c.sql.includes('UPDATE outreach_drafts'));
    expect((update?.params[1] as Date).toISOString()).toBe('2026-12-21T10:00:00.000Z');
    const activity = calls.find((c) => c.sql.includes('INSERT INTO outreach_activities'));
    expect(activity?.params[5]).toContain('Auto-scheduled Email 2');
  });

  it('does nothing when auto follow-ups are off or lead closed', async () => {
    const query = vi.fn(async (sql: string) => {
      if (sql.includes('FROM outreach_campaigns')) return { rows: [{ id: 'camp-1', auto_followups: false }] };
      return { rows: [] };
    });
    const res = await autoScheduleNextFollowUp({ query } as never, {
      lead: { id: 'lead-1', account_id: 'acct-1', workspace_id: 'ws-1', campaign_id: 'camp-1', company_name: 'Harbor', status: 'contacted' },
      draft: { id: 'd1', lead_id: 'lead-1', step: 1, status: 'sent' },
      userId: 'u1',
    });
    expect(res).toBeNull();
    const closed = await autoScheduleNextFollowUp({ query: vi.fn() } as never, {
      lead: { id: 'lead-1', account_id: 'acct-1', workspace_id: 'ws-1', campaign_id: 'camp-1', company_name: 'Harbor', status: 'replied' },
      draft: { id: 'd1', lead_id: 'lead-1', step: 1, status: 'sent' },
      userId: 'u1',
    });
    expect(closed).toBeNull();
  });
});
