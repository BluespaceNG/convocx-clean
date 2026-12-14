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

function createApp(): Express {
  const app = express();
  app.use(express.json());
  app.locals.pg = {
    query: vi.fn(async (sql: string) => {
      const s = String(sql);
      if (s.includes('FROM users u JOIN accounts a') && s.includes('u.id = $1')) {
        return { rows: [{
          id: 'user-9', display_name: 'Agent Nine', email: 'agent9@test.com', avatar_url: null,
          role: 'agent', created_at: '2026-01-01T00:00:00Z', account_id: 'acct-9',
          workspace_id: 'ws-9', account_name: 'Acme', plan: 'growth',
        }] };
      }
      if (s.includes('FROM super_admins')) return { rows: [] };
      if (s.includes('FROM sso_links')) {
        return { rows: [{ provider: 'allpost', provider_user_id: 'mx-42', provider_workspace_id: 'mx-ws-1' }] };
      }
      if (s.includes('FROM workspace_members wm')) {
        return { rows: [{
          workspace_id: 'ws-9', workspace_name: 'Acme Support', account_id: 'acct-9', account_name: 'Acme',
          plan: 'growth', plan_status: 'active', role_key: 'agent', status: 'active',
          joined_at: '2026-01-02', channels_count: 3, conversations_count: 44, members_count: 5,
        }] };
      }
      if (s.includes('JOIN workspaces w ON w.id = a.workspace_id')) return { rows: [] }; // home already listed
      if (s.includes('FROM enterprise_plans')) return { rows: [{}] };
      return { rows: [] };
    }),
  };
  app.use('/api/enterprise', enterpriseRouter);
  return app;
}

describe('GET /api/enterprise/users/:id', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it('returns user detail with workspaces, SSO link and impersonation flag', async () => {
    const res = await request(createApp()).get('/api/enterprise/users/user-9');
    expect(res.status).toBe(200);
    expect(res.body.user.email).toBe('agent9@test.com');
    expect(res.body.user.effectiveRole).toBe('agent');
    expect(res.body.canImpersonate).toBe(true);
    expect(res.body.linkedProviders[0].providerWorkspaceId).toBe('mx-ws-1');
    expect(res.body.workspaces).toHaveLength(1);
    expect(res.body.workspaces[0].name).toBe('Acme Support');
    expect(res.body.workspaces[0].plan).toBe('growth');
    expect(res.body.workspaces[0].conversations).toBe(44);
    expect(res.body.workspaces[0].isHome).toBe(true);
  });

  it('404s for an unknown user', async () => {
    const app = express();
    app.use(express.json());
    app.locals.pg = { query: vi.fn(async () => ({ rows: [] })) };
    app.use('/api/enterprise', enterpriseRouter);
    const res = await request(app).get('/api/enterprise/users/nope');
    expect(res.status).toBe(404);
  });
});
