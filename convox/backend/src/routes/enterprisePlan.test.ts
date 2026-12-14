import { describe, it, expect, vi, beforeEach } from 'vitest';
import express, { Express } from 'express';
import request from 'supertest';

vi.mock('../config/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

vi.mock('../middleware/auth', () => ({
  authMiddleware: () => (req: any, _res: any, next: any) => {
    req.auth = { userId: 'super-1', userEmail: 'super@bluespace.ng', accountId: 'acct-1', workspaceId: 'ws-1', isSuperAdmin: true, superAdminStage: 1, role: 'super_admin_s1', roleLabel: 'Super Admin', permissions: [], canImpersonate: true, impersonatedBy: null, impersonatedAt: null, plan: { tier: 'business', status: 'active', level: 2 }, createdAt: new Date().toISOString(), nextPaymentDate: null, subscriptionCode: null };
    next();
  },
}));

import { enterpriseRouter } from './enterprise';

function createApp(pgQuery: ReturnType<typeof vi.fn>): Express {
  const app = express();
  app.use(express.json());
  app.locals.pg = { query: pgQuery };
  app.use('/api/enterprise', enterpriseRouter);
  return app;
}

describe('PATCH /api/enterprise/workspaces/:id/plan', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it('grants unlimited with no subscription (clears subscription fields)', async () => {
    const q = vi.fn(async (sql: string) => {
      if (sql.includes('UPDATE accounts SET')) return { rows: [{ id: 'ws-9', name: 'Acme', plan: 'unlimited', plan_status: 'active' }] };
      return { rows: [] };
    });
    const res = await request(createApp(q))
      .patch('/api/enterprise/workspaces/ws-9/plan')
      .send({ plan: 'unlimited' });
    expect(res.status).toBe(200);
    expect(res.body.workspace.plan).toBe('unlimited');
    const upd = q.mock.calls.find((c) => String(c[0]).includes('UPDATE accounts SET'));
    // params: [id, plan, status|null, grantUnlimited=true] -> subscription_code/email_token cleared in SQL CASE
    expect(upd![1]).toEqual(['ws-9', 'unlimited', null, true]);
    expect(String(upd![0])).toContain('subscription_code = CASE WHEN $4 THEN NULL');
  });

  it('assigns a paid plan keeping subscription fields', async () => {
    const q = vi.fn(async (sql: string) => {
      if (sql.includes('UPDATE accounts SET')) return { rows: [{ id: 'ws-9', name: 'Acme', plan: 'growth', plan_status: 'active' }] };
      return { rows: [] };
    });
    const res = await request(createApp(q))
      .patch('/api/enterprise/workspaces/ws-9/plan')
      .send({ plan: 'growth', status: 'active' });
    expect(res.status).toBe(200);
    const upd = q.mock.calls.find((c) => String(c[0]).includes('UPDATE accounts SET'));
    expect(upd![1]).toEqual(['ws-9', 'growth', 'active', false]);
  });

  it('422s on an unknown plan', async () => {
    const q = vi.fn();
    const res = await request(createApp(q))
      .patch('/api/enterprise/workspaces/ws-9/plan')
      .send({ plan: 'enterprise-plus' });
    expect(res.status).toBe(422);
    expect(q).not.toHaveBeenCalled();
  });

  it('404s for an unknown workspace', async () => {
    const q = vi.fn(async () => ({ rows: [] }));
    const res = await request(createApp(q))
      .patch('/api/enterprise/workspaces/nope/plan')
      .send({ plan: 'business' });
    expect(res.status).toBe(404);
  });
});
