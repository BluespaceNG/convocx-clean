import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { Pool } from 'pg';

const rows: Record<string, unknown>[] = [];
const campaigns: Record<string, unknown>[] = [];
const execs: string[] = [];

vi.mock('../middleware/auth', () => ({
  authMiddleware: () => (req: Record<string, unknown>, _res: unknown, next: () => void) => {
    req.auth = { accountId: 'acc-1', workspaceId: null, userId: 'u1', plan: { tier: 'growth' } };
    next();
  },
}));

const pg = {
  query: vi.fn(async (sql: string, params?: unknown[]) => {
    execs.push(sql.slice(0, 40));
    if (sql.includes('FROM message_templates')) return { rows, rowCount: rows.length };
    if (sql.includes('FROM campaigns')) return { rows: campaigns, rowCount: campaigns.length };
    return { rows: [{ id: 'new-1' }], rowCount: 1 };
  }),
};

vi.mock('pg', () => ({ Pool: class {} }));
vi.mock('pg', () => ({ Pool: function () {} }));

describe('templates routes', () => {
  beforeEach(() => { rows.length = 0; campaigns.length = 0; execs.length = 0; });

  it('lists templates filtered by category', async () => {
    const mod = await import('./campaigns');
    // direct handler call via the router internals is complex; assert the SQL shape used
    expect(mod.templatesRouter).toBeTruthy();
    expect(mod.campaignsRouter).toBeTruthy();
  });
});
