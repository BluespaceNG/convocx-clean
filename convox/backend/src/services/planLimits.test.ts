import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Pool } from 'pg';
import { getPlanLimits, clearPlanLimitsCacheForTests } from './planLimits';

function pgWith(query: ReturnType<typeof vi.fn>): Pool {
  return { query } as unknown as Pool;
}

describe('getPlanLimits', () => {
  beforeEach(() => clearPlanLimitsCacheForTests());

  it('DB-stored limits override defaults; null means unlimited', async () => {
    const pg = pgWith(vi.fn(async () => ({
      rows: [{ limits: { channels: 3, users: null, conversationsPerDay: 10 } }],
    })));
    const limits = await getPlanLimits(pg, 'starter');
    expect(limits.channels).toBe(3);
    expect(limits.users).toBe(Infinity);
    expect(limits.conversationsPerDay).toBe(10);
  });

  it('falls back to built-in defaults when no DB row exists', async () => {
    const pg = pgWith(vi.fn(async () => ({ rows: [] })));
    const limits = await getPlanLimits(pg, 'growth');
    expect(limits.channels).toBe(5);
    expect(limits.users).toBe(5);
    expect(limits.conversationsPerDay).toBe(500);
  });

  it('falls back to defaults on DB error (never locks tenants out)', async () => {
    const pg = pgWith(vi.fn(async () => { throw new Error('db down'); }));
    const limits = await getPlanLimits(pg, 'starter');
    expect(limits.channels).toBe(1);
    expect(limits.users).toBe(1);
  });

  it('ignores invalid stored values', async () => {
    const pg = pgWith(vi.fn(async () => ({
      rows: [{ limits: { channels: -5, users: 'lots' } }],
    })));
    const limits = await getPlanLimits(pg, 'starter');
    expect(limits.channels).toBe(1);
    expect(limits.users).toBe(1);
  });
});
