import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Pool } from 'pg';
import { consumeAiCredit, getAiCreditsUsed, currentAiMonth } from './aiCredits';
import { getPlanLimits, clearPlanLimitsCacheForTests } from './planLimits';

function pgWith(query: ReturnType<typeof vi.fn>): Pool {
  return { query } as unknown as Pool;
}

describe('AI credits metering', () => {
  it('consumes a credit under the limit', async () => {
    const q = vi.fn(async (sql: string) => {
      if (String(sql).includes('SELECT credits_used')) return { rows: [{ credits_used: 2 }] };
      return { rows: [] };
    });
    const verdict = await consumeAiCredit(pgWith(q), 'ws-1', 300);
    expect(verdict).toBe('ok');
    expect(q.mock.calls.some((c) => String(c[0]).includes('INSERT INTO ai_credit_usage'))).toBe(true);
    const month = currentAiMonth();
    expect(month).toMatch(/^\d{4}-\d{2}$/);
  });

  it('refuses at the limit without incrementing', async () => {
    const q = vi.fn(async () => ({ rows: [{ credits_used: 300 }] }));
    const verdict = await consumeAiCredit(pgWith(q), 'ws-1', 300);
    expect(verdict).toBe('exhausted');
    expect(q.mock.calls.some((c) => String(c[0]).includes('INSERT INTO ai_credit_usage'))).toBe(false);
  });

  it('zero-credit plans are always exhausted', async () => {
    const q = vi.fn(async () => ({ rows: [] }));
    expect(await consumeAiCredit(pgWith(q), 'ws-1', 0)).toBe('exhausted');
  });

  it('unlimited plans and missing workspace skip metering', async () => {
    const q = vi.fn(async () => ({ rows: [] }));
    expect(await consumeAiCredit(pgWith(q), 'ws-1', Infinity)).toBe('ok');
    expect(await consumeAiCredit(pgWith(q), null, 5)).toBe('ok');
    expect(q).not.toHaveBeenCalled();
  });

  it('reads current-month usage', async () => {
    const q = vi.fn(async () => ({ rows: [{ credits_used: 42 }] }));
    expect(await getAiCreditsUsed(pgWith(q), 'ws-1')).toBe(42);
    expect(await getAiCreditsUsed(pgWith(q), null)).toBe(0);
  });
});

describe('getPlanLimits new dimensions', () => {
  beforeEach(() => clearPlanLimitsCacheForTests());

  it('absent keys fall back to defaults (partial rows do not uncap)', async () => {
    const pg = pgWith(vi.fn(async () => ({ rows: [{ limits: { users: 3 } }] })));
    const limits = await getPlanLimits(pg, 'starter');
    expect(limits.users).toBe(3);
    expect(limits.channels).toBe(1);
    expect(limits.departments).toBe(1);
    expect(limits.templates).toBe(10);
    expect(limits.aiCredits).toBe(0);
  });

  it('explicit null still means unlimited for new dimensions', async () => {
    const pg = pgWith(vi.fn(async () => ({
      rows: [{ limits: { departments: null, templates: null, aiCredits: null } }],
    })));
    const limits = await getPlanLimits(pg, 'starter');
    expect(limits.departments).toBe(Infinity);
    expect(limits.templates).toBe(Infinity);
    expect(limits.aiCredits).toBe(Infinity);
  });
});
