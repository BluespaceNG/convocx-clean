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

vi.mock('../middleware/admin', () => ({
  superAdminMiddleware: () => (_req: any, _res: any, next: any) => next(),
  superAdminStageMiddleware: () => (_req: any, _res: any, next: any) => next(),
  isSuperAdmin: vi.fn(async () => true),
}));

import { rbacRouter } from './rbac';

function mockClient(opts: { emailExists?: boolean } = {}) {
  const queries: Array<{ sql: string; params: unknown[] }> = [];
  const client = {
    query: vi.fn(async (sql: string, params?: unknown[]) => {
      queries.push({ sql, params: params ?? [] });
      if (sql.includes('SELECT id FROM users WHERE email')) return { rows: opts.emailExists ? [{ id: 'old' }] : [] };
      if (sql.includes('INSERT INTO accounts')) return { rows: [{ id: 'acc-9', name: 'Acme' }] };
      if (sql.includes('SELECT id FROM workspaces')) return { rows: [] };
      if (sql.includes('INSERT INTO workspaces')) return { rows: [{ id: 'ws-9' }] };
      if (sql.includes('UPDATE accounts SET workspace_id')) return { rows: [] };
      if (sql.includes('INSERT INTO users')) return { rows: [{ id: 'u-9', email: 'new@acme.test', display_name: 'New Admin' }] };
      if (sql.includes('INSERT INTO super_admins')) return { rows: [] };
      return { rows: [] };
    }),
    release: vi.fn(),
  };
  const pg = { query: vi.fn(async () => ({ rows: [] })), connect: vi.fn(async () => client) };
  return { pg, client, queries };
}

function createApp(pg: unknown): Express {
  const app = express();
  app.use(express.json());
  app.locals.pg = pg;
  app.use('/api/rbac', rbacRouter);
  return app;
}

describe('POST /api/rbac/users (create platform user)', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it('creates a super admin stage 1 with account + workspace', async () => {
    const { pg, queries } = mockClient();
    const res = await request(createApp(pg))
      .post('/api/rbac/users')
      .send({ email: 'new@acme.test', password: 'Password123!', displayName: 'New Admin', role: 'super_admin_s1', accountName: 'Acme' });
    expect(res.status).toBe(201);
    expect(res.body.user.role).toBe('super_admin_s1');
    expect(res.body.user.email).toBe('new@acme.test');
    const stageInsert = queries.find((q) => q.sql.includes('INSERT INTO super_admins'));
    expect(stageInsert).toBeDefined();
    expect(stageInsert!.params).toEqual(['u-9', 1]);
    const userInsert = queries.find((q) => q.sql.includes('INSERT INTO users'));
    expect(userInsert!.sql).toContain('workspace_id');
  });

  it('409s on duplicate email', async () => {
    const { pg } = mockClient({ emailExists: true });
    const res = await request(createApp(pg))
      .post('/api/rbac/users')
      .send({ email: 'dup@acme.test', password: 'Password123!', role: 'agent' });
    expect(res.status).toBe(409);
  });

  it('422s on invalid payload', async () => {
    const { pg } = mockClient();
    const res = await request(createApp(pg))
      .post('/api/rbac/users')
      .send({ email: 'not-an-email', password: 'short' });
    expect(res.status).toBe(422);
  });
});
