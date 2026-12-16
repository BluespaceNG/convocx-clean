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
import { clearPlanLimitsCacheForTests } from '../services/planLimits';

interface MockOpts { override?: Record<string, unknown>; rowCount?: number }

function createApp(opts: MockOpts = {}): { app: Express; q: ReturnType<typeof vi.fn> } {
  const q = vi.fn(async (sql: string, params: unknown[] = []) => {
    const s = String(sql);
    if (s.includes('COUNT(*)::int AS count FROM users')) return { rows: [{ count: 42 }] };
    if (s.includes('FROM users u LEFT JOIN super_admins')) return { rows: [] };
    if (s.includes('limits_override, ai_credits_grant')) {
      return { rows: [{ plan: 'growth', limits_override: opts.override ?? {}, ai_credits_grant: 50 }] };
    }
    if (s.includes('SELECT limits_override FROM accounts') || s.includes('limits_override, ai_credits_grant FROM accounts WHERE id = $1')) {
      return { rows: [{ limits_override: opts.override ?? {} }] };
    }
    if (s.includes('UPDATE accounts SET limits_override')) return { rows: [], rowCount: 1 };
    if (s.includes('SELECT COALESCE(plan')) return { rows: [{ plan: 'growth' }] };
    if (s.includes('enterprise_plans')) return { rows: [{}] };
    if (s.includes('UPDATE accounts SET ai_credits_grant')) {
      return { rows: [{ id: params[0], ai_credits_grant: params[1] }], rowCount: 1 };
    }
    if (s.includes('UPDATE accounts SET trial_ends_at')) {
      return { rows: [{ id: params[0], trial_ends_at: params[1] ?? '2027-01-01' }], rowCount: 1 };
    }
    if (s.includes('SELECT workspace_id FROM accounts')) return { rows: [{ workspace_id: 'ws-9' }] };
    if (s.includes('SELECT id FROM users WHERE id = $1 AND account_id')) return { rows: [{ id: params[0] }] };
    if (s.includes("FROM roles WHERE key")) return { rows: ['agent', 'workspace_admin'].includes(String(params[0])) ? [{ key: params[0] }] : [] };
    if (s.includes('INSERT INTO workspace_members')) return { rows: [], rowCount: 1 };
    if (s.includes('UPDATE workspace_members')) return { rows: [], rowCount: opts.rowCount ?? 1 };
    if (s.includes('DELETE FROM workspace_members')) return { rows: [], rowCount: opts.rowCount ?? 1 };
    if (s.includes('SELECT stage FROM super_admins')) return { rows: [] };
    if (s.includes('DELETE FROM users WHERE id')) return { rows: [], rowCount: opts.rowCount ?? 1 };
    return { rows: [], rowCount: 0 };
  });
  const client = {
    query: vi.fn(async (sql: string) => {
      const s = String(sql);
      if (s.includes('SELECT id FROM accounts')) return { rows: [{ id: 'acct-9' }] };
      return { rows: [], rowCount: 1 };
    }),
    release: vi.fn(),
  };
  const app = express();
  app.use(express.json());
  app.locals.pg = { query: q, connect: vi.fn(async () => client) };
  app.use('/api/enterprise', enterpriseRouter);
  return { app, q };
}

describe('enterprise parity endpoints', () => {
  beforeEach(() => { vi.clearAllMocks(); clearPlanLimitsCacheForTests(); });

  it('PATCH limits merges overrides (empty clears, null unlimits)', async () => {
    const { app, q } = createApp({ override: { users: 2, channels: 9 } });
    const res = await request(app)
      .patch('/api/enterprise/workspaces/acct-9/limits')
      .send({ limits: { users: '', channels: 3, templates: null } });
    expect(res.status).toBe(200);
    expect(res.body.override).toEqual({ channels: 3, templates: null });
    const upd = q.mock.calls.find((c) => String(c[0]).includes('UPDATE accounts SET limits_override'));
    expect(JSON.parse(String(upd![1][1]))).toEqual({ channels: 3, templates: null });
  });

  it('GET limits returns plan + override + effective + grant', async () => {
    const { app } = createApp({ override: { users: 7 } });
    const res = await request(app).get('/api/enterprise/workspaces/acct-9/limits');
    expect(res.status).toBe(200);
    expect(res.body.plan).toBe('growth');
    expect(res.body.override).toEqual({ users: 7 });
    expect(res.body.aiCreditsGrant).toBe(50);
    expect(res.body.effective.users).toBe(7);
  });

  it('PATCH ai-credits grant validates non-negative', async () => {
    const { app } = createApp();
    const bad = await request(app).patch('/api/enterprise/workspaces/acct-9/ai-credits').send({ grant: -5 });
    expect(bad.status).toBe(422);
    const ok = await request(app).patch('/api/enterprise/workspaces/acct-9/ai-credits').send({ grant: 250 });
    expect(ok.status).toBe(200);
    expect(ok.body.workspace.ai_credits_grant).toBe(250);
  });

  it('trial-end validates date; end-trial sets past date query', async () => {
    const { app } = createApp();
    const bad = await request(app).post('/api/enterprise/workspaces/acct-9/trial-end').send({ endsAt: 'not-a-date' });
    expect(bad.status).toBe(422);
    const ok = await request(app).post('/api/enterprise/workspaces/acct-9/trial-end').send({ endsAt: '2027-01-15T00:00:00.000Z' });
    expect(ok.status).toBe(200);
    const ended = await request(app).post('/api/enterprise/workspaces/acct-9/end-trial').send({});
    expect(ended.status).toBe(200);
  });

  it('attach / update role / detach membership', async () => {
    const { app } = createApp();
    const attach = await request(app).post('/api/enterprise/workspaces/acct-9/users').send({ userId: 'user-9', roleKey: 'agent' });
    expect(attach.status).toBe(201);
    const upd = await request(app).put('/api/enterprise/workspaces/acct-9/users').send({ userId: 'user-9', roleKey: 'workspace_admin' });
    expect(upd.status).toBe(200);
    const det = await request(app).delete('/api/enterprise/workspaces/acct-9/users/user-9');
    expect(det.status).toBe(200);
    const badRole = await request(app).post('/api/enterprise/workspaces/acct-9/users').send({ userId: 'user-9', roleKey: 'owner' });
    expect(badRole.status).toBe(422);
  });

  it('delete user: self refused, normal user deleted', async () => {
    const { app } = createApp();
    const self = await request(app).delete('/api/enterprise/users/super-1');
    expect(self.status).toBe(403);
    const res = await request(app).delete('/api/enterprise/users/user-9');
    expect(res.status).toBe(200);
    expect(res.body.deleted).toBe(true);
  });

  it('delete workspace requires confirm and refuses own workspace', async () => {
    const { app } = createApp();
    const noConfirm = await request(app).delete('/api/enterprise/workspaces/acct-9').send({});
    expect(noConfirm.status).toBe(422);
    const own = await request(app).delete('/api/enterprise/workspaces/acct-1').send({ confirm: true });
    expect(own.status).toBe(403);
    const ok = await request(app).delete('/api/enterprise/workspaces/acct-9').send({ confirm: true });
    expect(ok.status).toBe(200);
  });

  it('users list paginates with q filter params', async () => {
    const { app, q } = createApp();
    const res = await request(app).get('/api/enterprise/users?q=ab&page=2');
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(42);
    expect(res.body.page).toBe(2);
    const listCall = q.mock.calls.find((c) => String(c[0]).includes('FROM users u LEFT JOIN super_admins') && String(c[0]).includes('LIMIT'));
    expect(listCall![1]).toEqual(['%ab%', 20, 20]);
  });
});
