import { describe, it, expect, vi, beforeEach } from 'vitest';
import express, { Express, Request, Response, NextFunction } from 'express';
import request from 'supertest';
import { rbacRouter } from './rbac';
import type { AuthInfo } from '../middleware/types';

vi.mock('../middleware/auth', () => ({
  authMiddleware: () => (_req: Request, _res: Response, next: NextFunction) => next(),
}));

vi.mock('../config/logger', () => ({
  logger: {
    error: vi.fn(),
    warn: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
  },
}));

vi.mock('../config', () => ({
  config: {
    jwt: {
      secret: 'test-jwt-secret',
      expiresIn: '7d',
    },
  },
}));

function makeAuth(info?: Partial<AuthInfo>): AuthInfo {
  return {
    userId: 'user-1',
    userEmail: 'owner@convocx.com',
    accountId: 'acct-1',
    accountName: 'TestCo',
    plan: { tier: 'growth', status: 'active', level: 1 },
    createdAt: new Date().toISOString(),
    nextPaymentDate: null,
    subscriptionCode: null,
    role: 'workspace_admin',
    roleLabel: 'Workspace Admin',
    permissions: ['team.manage', 'billing.manage'],
    superAdminStage: null,
    isSuperAdmin: false,
    canImpersonate: false,
    impersonatedBy: null,
    impersonatedAt: null,
    ...info,
  };
}

function createApp(overrides?: {
  auth?: Partial<AuthInfo>;
  query?: ReturnType<typeof vi.fn>;
}): { app: Express; query: ReturnType<typeof vi.fn> } {
  const query = overrides?.query ?? vi.fn().mockResolvedValue({ rows: [] });
  const app = express();
  app.use(express.json());

  // Inject auth before router middleware.
  app.use((req: Request, _res: Response, next: NextFunction) => {
    (req as any).auth = makeAuth(overrides?.auth);
    next();
  });
  // Replace the router-level authMiddleware with a pass-through.
  app.use((req: Request, _res: Response, next: NextFunction) => {
    next();
  });
  app.locals.pg = { query };
  app.use('/api/rbac', rbacRouter);
  return { app, query };
}

describe('rbac routes', () => {
  describe('GET /api/rbac/roles', () => {
    beforeEach(() => vi.clearAllMocks());

    it('returns roles with permission toggles for a workspace admin', async () => {
      const { app, query } = createApp();

      query
        .mockResolvedValueOnce({
          rows: [
            { key: 'agent', name: 'Agent', description: 'Inbox operator', scope: 'workspace', is_system: true },
            { key: 'workspace_admin', name: 'Workspace Admin', description: 'Manages workspace', scope: 'workspace', is_system: true },
          ],
        })
        .mockResolvedValueOnce({
          rows: [
            { key: 'inbox.view', name: 'View inbox', description: null, category: 'inbox' },
            { key: 'team.manage', name: 'Manage team', description: null, category: 'team' },
          ],
        })
        .mockResolvedValueOnce({
          rows: [
            { roleKey: 'agent', permissionKey: 'inbox.view', enabled: true },
            { roleKey: 'agent', permissionKey: 'team.manage', enabled: false },
            { roleKey: 'workspace_admin', permissionKey: 'team.manage', enabled: true },
          ],
        });

      const res = await request(app).get('/api/rbac/roles');

      expect(res.status).toBe(200);
      expect(res.body.roles).toHaveLength(2);
      expect(res.body.roles[0].permissions.find((p: any) => p.key === 'team.manage').enabled).toBe(false);
      expect(res.body.roles[1].permissions.find((p: any) => p.key === 'team.manage').enabled).toBe(true);
    });

    it('returns 403 for a plain agent', async () => {
      const { app } = createApp({ auth: { role: 'agent', roleLabel: 'Agent', isSuperAdmin: false, permissions: ['inbox.view'] } });
      const res = await request(app).get('/api/rbac/roles');
      expect(res.status).toBe(403);
    });
  });

  describe('PUT /api/rbac/roles/:roleKey/permissions/:permissionKey', () => {
    it('toggles a workspace role permission', async () => {
      const { app, query } = createApp();
      query.mockResolvedValueOnce({ rows: [{ scope: 'workspace', is_system: true }] })
        .mockResolvedValueOnce({ rows: [{ role_key: 'agent', permission_key: 'inbox.view', enabled: true }] })
        .mockResolvedValueOnce({ rows: [] });

      const res = await request(app)
        .put('/api/rbac/roles/agent/permissions/inbox.view')
        .send({ enabled: false });

      expect(res.status).toBe(200);
      expect(res.body.enabled).toBe(false);
      expect(query.mock.calls[2][0]).toContain('UPDATE role_permissions');
    });

    it('rejects non-boolean enabled', async () => {
      const { app } = createApp();
      const res = await request(app)
        .put('/api/rbac/roles/agent/permissions/inbox.view')
        .send({ enabled: 'yes' });
      expect(res.status).toBe(422);
    });

    it('rejects an unknown role', async () => {
      const { app } = createApp();
      const res = await request(app)
        .put('/api/rbac/roles/bogus/permissions/inbox.view')
        .send({ enabled: true });
      expect(res.status).toBe(400);
    });

    it('forbids a workspace admin from toggling platform roles', async () => {
      const { app, query } = createApp();
      query.mockResolvedValueOnce({ rows: [{ scope: 'platform', is_system: true }] });
      const res = await request(app)
        .put('/api/rbac/roles/super_admin_s1/permissions/platform.manage')
        .send({ enabled: false });
      expect(res.status).toBe(403);
    });
  });

  describe('super admin stage management', () => {
    it('lists super admins (super admin only)', async () => {
      const { app, query } = createApp({ auth: { isSuperAdmin: true, superAdminStage: 1, role: 'super_admin_s1' } });
      query.mockResolvedValueOnce({
        rows: [{ user_id: 'sa-1', email: 'sa@convocx.com', display_name: 'SA', stage: 1 }],
      });

      const res = await request(app).get('/api/rbac/super-admins');
      expect(res.status).toBe(200);
      expect(res.body.superAdmins[0].stage).toBe(1);
    });

    it('rejects non-super-admin list access', async () => {
      const { app } = createApp();
      const res = await request(app).get('/api/rbac/super-admins');
      expect(res.status).toBe(403);
    });

    it('sets a super admin stage', async () => {
      const { app, query } = createApp({ auth: { isSuperAdmin: true, superAdminStage: 1, role: 'super_admin_s1' } });
      query
        .mockResolvedValueOnce({ rows: [{ id: 'user-2' }] }) // user exists
        .mockResolvedValueOnce({ rows: [] }); // upsert

      const res = await request(app)
        .put('/api/rbac/super-admins/user-2')
        .send({ stage: 2 });

      expect(res.status).toBe(200);
      expect(res.body.stage).toBe(2);
    });

    it('rejects an invalid stage', async () => {
      const { app } = createApp({ auth: { isSuperAdmin: true, superAdminStage: 1, role: 'super_admin_s1' } });
      const res = await request(app)
        .put('/api/rbac/super-admins/user-2')
        .send({ stage: 5 });
      expect(res.status).toBe(422);
    });
  });

  describe('POST /api/rbac/impersonate', () => {
    it('allows a stage-1 super admin to impersonate a user', async () => {
      const { app, query } = createApp({
        auth: { isSuperAdmin: true, superAdminStage: 1, role: 'super_admin_s1', permissions: ['impersonate', 'platform.manage'] },
      });
      query
        .mockResolvedValueOnce({ rows: [{ id: 'target-1', email: 'target@convocx.com', account_id: 'acct-2' }] })
        .mockResolvedValueOnce({ rows: [{ role: 'agent' }] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [{ permission_key: 'inbox.view' }] });

      const res = await request(app)
        .post('/api/rbac/impersonate')
        .send({ userId: 'target-1' });

      expect(res.status).toBe(200);
      expect(res.body.impersonating).toBe(true);
      expect(res.body.token).toBeTruthy();
      expect(res.body.user.email).toBe('target@convocx.com');
    });

    it('forbids a stage-2 super admin from impersonating', async () => {
      const { app } = createApp({
        auth: { isSuperAdmin: true, superAdminStage: 2, role: 'super_admin_s2', canImpersonate: false, permissions: ['platform.manage'] },
      });
      const res = await request(app)
        .post('/api/rbac/impersonate')
        .send({ userId: 'target-1' });
      expect(res.status).toBe(403);
    });

    it('forbids a non-super-admin from impersonating', async () => {
      const { app } = createApp();
      const res = await request(app)
        .post('/api/rbac/impersonate')
        .send({ userId: 'target-1' });
      expect(res.status).toBe(403);
    });
  });
});