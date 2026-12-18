import { describe, it, expect, vi } from 'vitest';
import { OutreachError } from './outreachAgent';
import { processDueOutreachSchedules } from './outreachScheduler';

const baseRow = {
  id: 'draft-1', lead_id: 'lead-1', step: 1, account_id: 'acct-1', workspace_id: 'ws-1',
  actor_user_id: 'user-1', schedule_attempts: 0, company_name: 'Harbor Physio', campaign_id: 'camp-1',
  timezone: 'UTC', send_window_start: '09:00', send_window_end: '17:00',
  send_days: [1, 2, 3, 4, 5], follow_up_delay_days: 3, auto_followups: false,
};

function makePg(sendDraft: ReturnType<typeof vi.fn>) {
  const calls: Array<{ sql: string; params: unknown[] }> = [];
  const pg = {
    query: vi.fn(async (sql: string, params: unknown[] = []) => {
      calls.push({ sql, params });
      if (sql.includes('FROM outreach_drafts d') && sql.includes('ORDER BY d.scheduled_at')) return { rows: [baseRow] };
      if (sql.includes('SET schedule_lock_until = $3') && sql.includes('RETURNING id')) return { rows: [{ id: 'draft-1' }] };
      return { rows: [] };
    }),
  };
  return { pg, calls, sendDraft };
}

describe('processDueOutreachSchedules', () => {
  it('claims and sends a due scheduled draft, then clears the schedule fields', async () => {
    const sendDraft = vi.fn().mockResolvedValue({});
    const { pg, calls } = makePg(sendDraft);
    const now = new Date('2026-12-21T09:00:00Z');
    const summary = await processDueOutreachSchedules(pg as never, { now, sendDraft: sendDraft as never });
    expect(summary).toMatchObject({ due: 1, sent: 1, retried: 0, failed: 0, skipped: 0 });
    expect(sendDraft).toHaveBeenCalledWith(pg, {
      accountId: 'acct-1', workspaceId: 'ws-1', userId: 'user-1', leadId: 'lead-1', draftId: 'draft-1',
    });
    const clear = calls.find((c) => c.sql.includes('schedule_lock_until = NULL') && c.sql.includes('schedule_error = NULL'));
    expect(clear).toBeTruthy();
  });

  it('retries retryable failures (daily cap) and fails permanent banned-claim drafts', async () => {
    const sendDraft = vi.fn()
      .mockRejectedValueOnce(new OutreachError(429, 'OUTREACH_DAILY_CAP', 'Daily cap reached'))
      .mockRejectedValueOnce(new OutreachError(422, 'OUTREACH_BANNED_CLAIM', 'Blocked phrase'));
    const { pg, calls } = makePg(sendDraft);
    const now = new Date('2026-12-21T09:00:00Z');
    const first = await processDueOutreachSchedules(pg as never, { now, sendDraft: sendDraft as never });
    expect(first).toMatchObject({ due: 1, sent: 0, retried: 1, failed: 0 });
    const retryUpdate = calls.find((c) => c.sql.includes('scheduled_at = $2, schedule_error = $3'));
    expect(retryUpdate).toBeTruthy();
    expect((retryUpdate?.params[1] as Date).getTime()).toBeGreaterThan(now.getTime());

    calls.length = 0;
    const second = await processDueOutreachSchedules(pg as never, { now, sendDraft: sendDraft as never });
    expect(second).toMatchObject({ due: 1, sent: 0, retried: 0, failed: 1 });
    expect(calls.some((c) => c.sql.includes('scheduled_at = NULL, schedule_error = $2'))).toBe(true);
    const failedActivity = calls.find((c) => c.sql.includes('send.schedule_failed'));
    expect(failedActivity).toBeTruthy();
  });

  it('skips when another worker holds the lease', async () => {
    const sendDraft = vi.fn();
    const pg = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('FROM outreach_drafts d') && sql.includes('ORDER BY d.scheduled_at')) return { rows: [baseRow] };
        if (sql.includes('RETURNING id')) return { rows: [] }; // claim lost
        return { rows: [] };
      }),
    };
    const summary = await processDueOutreachSchedules(pg as never, { now: new Date('2026-12-21T09:00:00Z'), sendDraft: sendDraft as never });
    expect(summary).toMatchObject({ due: 1, sent: 0, skipped: 1 });
    expect(sendDraft).not.toHaveBeenCalled();
  });
});
