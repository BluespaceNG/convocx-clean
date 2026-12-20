import { describe, it, expect, vi, beforeEach } from 'vitest';
import express, { Express } from 'express';
import request from 'supertest';
import type { Pool } from 'pg';
import type { AuthInfo } from '../middleware/types';

vi.mock('../middleware/rateLimit', () => ({
  authLoginLimiter: vi.fn((_req: any, _res: any, next: any) => next()),
  authRegisterLimiter: vi.fn((_req: any, _res: any, next: any) => next()),
  generalLimiter: vi.fn((_req: any, _res: any, next: any) => next()),
}));

vi.mock('../config', () => ({
  config: {
    frontendUrl: 'https://app.convocx.com',
    jwt: {
      secret: 'test-jwt-secret',
      expiresIn: '7d',
    },
    allpost: {
      enabled: false,
      issuer: 'https://app.allpost.co/in',
      clientId: '',
      clientSecret: '',
      redirectUri: '',
      jwtPublicKey: '',
      allowedHosts: ['inbox.allpost.co'],
      bundleHosts: ['inbox.allpost.co'],
    },
  },
}));

vi.mock('../config/logger', () => ({
  logger: {
    error: vi.fn(),
    warn: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
  },
}));

const mockAuthMiddleware = vi.fn();
vi.mock('../middleware/auth', () => ({
  authMiddleware: (required: boolean) => mockAuthMiddleware,
}));

type MockQuery = ReturnType<typeof vi.fn>;

function createPoolMock(overrides?: { query?: MockQuery }): Pool {
  const queryFn = overrides?.query ?? vi.fn();
  return {
    query: queryFn,
    connect: vi.fn().mockResolvedValue({
      query: queryFn,
      release: vi.fn(),
      on: vi.fn(),
    }),
    end: vi.fn(),
    on: vi.fn(),
    totalCount: 0,
    idleCount: 0,
    waitingCount: 0,
    options: {},
    version: '16',
  } as unknown as Pool;
}

function makeAuth(info?: Partial<AuthInfo>): AuthInfo {
  return {
    userId: 'user-1',
    userEmail: 'test@example.com',
    accountId: 'acct-1',
    accountName: 'TestCo',
    plan: { tier: 'starter', status: 'active', level: 0 },
    createdAt: new Date().toISOString(),
    nextPaymentDate: null,
    subscriptionCode: null,
    role: 'workspace_admin',
    roleLabel: 'Workspace Admin',
    permissions: ['inbox.view', 'inbox.respond', 'team.manage'],
    superAdminStage: null,
    isSuperAdmin: false,
    canImpersonate: false,
    impersonatedBy: null,
    impersonatedAt: null,
    ...info,
  };
}

function getAuthPayload(res: any) {
  return {
    token: res.body.token,
    user: res.body.user,
    account: res.body.account,
  };
}

async function createApp(pgMock?: Pool): Promise<Express> {
  const { authRouter } = await import('./auth');
  const app = express();
  app.use(express.json());
  app.locals.pg = pgMock ?? createPoolMock();
  app.use('/api/auth', authRouter);
  return app;
}

describe('POST /api/auth/register', () => {
  let app: Express;
  let queryMock: MockQuery;

  beforeEach(async () => {
    vi.clearAllMocks();
    queryMock = vi.fn();
    app = await createApp(createPoolMock({ query: queryMock }));
  });

  it('returns 422 when accountName is missing', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .send({ email: 'a@b.com', password: 'password123' });

    expect(res.status).toBe(422);
    expect(res.body.error).toBe('Validation failed');
    expect(res.body.details).toBeDefined();
    expect(res.body.details.some((d: any) => d.field === 'accountName')).toBe(true);
  });

  it('returns 422 when email is invalid', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .send({ accountName: 'TestCo', email: 'not-an-email', password: 'password123' });

    expect(res.status).toBe(422);
    expect(res.body.error).toBe('Validation failed');
    expect(res.body.details.some((d: any) => d.field === 'email')).toBe(true);
  });

  it('returns 422 when password is missing', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .send({ accountName: 'TestCo', email: 'a@b.com' });

    expect(res.status).toBe(422);
    expect(res.body.error).toBe('Validation failed');
    expect(res.body.details.some((d: any) => d.field === 'password')).toBe(true);
  });

  it('returns 422 when password is shorter than 8 characters', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .send({ accountName: 'TestCo', email: 'a@b.com', password: 'short' });

    expect(res.status).toBe(422);
    expect(res.body.error).toBe('Validation failed');
    expect(res.body.details.some((d: any) => d.message.toLowerCase().includes('at least 8'))).toBe(true);
  });

  it('returns 409 when email already exists', async () => {
    queryMock
      .mockResolvedValueOnce({}) // BEGIN
      .mockResolvedValueOnce({ rows: [{ id: 'existing-user' }] }) // SELECT
      .mockResolvedValueOnce({}); // ROLLBACK

    const res = await request(app)
      .post('/api/auth/register')
      .send({ accountName: 'TestCo', email: 'dup@test.com', password: 'password123' });

    expect(res.status).toBe(409);
    expect(res.body.error).toContain('already exists');
  });

  it('returns 500 on DB error', async () => {
    queryMock.mockResolvedValueOnce({}); // BEGIN
    queryMock.mockRejectedValueOnce(new Error('DB down'));

    const res = await request(app)
      .post('/api/auth/register')
      .send({ accountName: 'TestCo', email: 'err@test.com', password: 'password123' });

    expect(res.status).toBe(500);
    expect(res.body.error).toContain('failed');
  });

  it('returns 201 with correct shape on success', async () => {
    queryMock
      .mockResolvedValueOnce({}) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // SELECT - no existing user
      .mockResolvedValueOnce({
        rows: [{ id: 'acct-1', name: 'TestCo', plan: 'starter', plan_status: 'active', created_at: '2025-01-01T00:00:00Z' }],
      })
      .mockResolvedValueOnce({ rows: [] }) // SELECT workspaces (ensureDefaultWorkspace)
      .mockResolvedValueOnce({ rows: [{ id: 'ws-1' }] }) // INSERT workspace
      .mockResolvedValueOnce({}) // UPDATE accounts.workspace_id
      .mockResolvedValueOnce({
        rows: [{ id: 'user-1', email: 'new@test.com', display_name: 'TestCo', role: 'workspace_admin' }],
      })
      .mockResolvedValueOnce({ rows: [{ user_id: 'user-1' }] }) // trial_usages insert
      .mockResolvedValueOnce({}); // COMMIT
    // getUserRbac queries
    queryMock
      .mockResolvedValueOnce({ rows: [{ role: 'workspace_admin' }] }) // users.role
      .mockResolvedValueOnce({ rows: [] }) // super_admins membership
      .mockResolvedValueOnce({
        rows: [
          { permission_key: 'inbox.view' },
          { permission_key: 'inbox.respond' },
          { permission_key: 'team.manage' },
          { permission_key: 'settings.manage' },
        ],
      }); // role_permissions

    const res = await request(app)
      .post('/api/auth/register')
      .send({ accountName: 'TestCo', email: 'new@test.com', password: 'password123', displayName: 'New User' });

    expect(res.status).toBe(201);
    const { token, user, account } = getAuthPayload(res);
    expect(token).toBeTruthy();
    expect(typeof token).toBe('string');

    expect(user).toMatchObject({
      id: 'user-1',
      email: 'new@test.com',
      displayName: 'TestCo',
      role: 'workspace_admin',
      permissions: ['inbox.view', 'inbox.respond', 'team.manage', 'settings.manage'],
      superAdminStage: null,
      isSuperAdmin: false,
      canImpersonate: false,
    });

    expect(account).toMatchObject({
      id: 'acct-1',
      name: 'TestCo',
      plan: 'starter',
      planStatus: 'active',
    });
    expect(account.limits).toEqual({
      channels: 1,
      conversationsPerDay: 50,
      users: 1,
      departments: 1,
      templates: 10,
      aiCredits: 0,
      storageMb: 500,
      csvImportRows: 0,
      features: ['unified_inbox'],
    });
  });
});

describe('POST /api/auth/login', () => {
  let app: Express;
  let queryMock: MockQuery;

  beforeEach(async () => {
    vi.clearAllMocks();
    queryMock = vi.fn();
    app = await createApp(createPoolMock({ query: queryMock }));
  });

  it('returns 422 when email is invalid', async () => {
    const res = await request(app).post('/api/auth/login').send({ email: 'not-email', password: 'password123' });
    expect(res.status).toBe(422);
    expect(res.body.error).toBe('Validation failed');
    expect(res.body.details.some((d: any) => d.field === 'email')).toBe(true);
  });

  it('returns 422 when password is missing', async () => {
    const res = await request(app).post('/api/auth/login').send({ email: 'a@b.com' });
    expect(res.status).toBe(422);
    expect(res.body.error).toBe('Validation failed');
    expect(res.body.details.some((d: any) => d.field === 'password')).toBe(true);
  });

  it('returns 401 when email not found', async () => {
    queryMock.mockResolvedValueOnce({ rows: [] });

    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: 'nobody@test.com', password: 'password123' });

    expect(res.status).toBe(401);
    expect(res.body.error).toContain('Invalid');
  });

  it('returns 401 when password does not match', async () => {
    queryMock.mockResolvedValueOnce({
      rows: [{
        id: 'user-1', email: 'test@example.com', password_hash: 'some-hash-not-matching',
        display_name: 'Test', role: 'admin', account_id: 'acct-1',
        account_name: 'TestCo', plan: 'starter', plan_status: 'active',
        created_at: '2025-01-01', next_payment_date: null, subscription_code: null,
      }],
    });

    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: 'test@example.com', password: 'wrong-password' });

    expect(res.status).toBe(401);
    expect(res.body.error).toContain('Invalid');
  });

  it('returns 500 on DB error', async () => {
    queryMock.mockRejectedValueOnce(new Error('DB down'));

    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: 'err@test.com', password: 'password123' });

    expect(res.status).toBe(500);
    expect(res.body.error).toContain('failed');
  });

  it('returns 200 with correct shape on success', async () => {
    const bcrypt = await import('bcryptjs');
    const hash = await bcrypt.hash('correct-password', 4);

    queryMock.mockResolvedValueOnce({
      rows: [{
        id: 'user-1', email: 'test@example.com', password_hash: hash,
        display_name: 'Test User', role: 'admin', account_id: 'acct-1',
        account_name: 'TestCo', plan: 'growth', plan_status: 'active',
        created_at: '2025-01-01', next_payment_date: null, subscription_code: null,
      }],
    });
    // getUserRbac queries
    queryMock
      .mockResolvedValueOnce({ rows: [{ role: 'workspace_admin' }] }) // users.role
      .mockResolvedValueOnce({ rows: [] }) // super_admins membership
      .mockResolvedValueOnce({
        rows: [
          { permission_key: 'inbox.view' },
          { permission_key: 'inbox.respond' },
          { permission_key: 'team.manage' },
        ],
      }); // role_permissions

    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: 'test@example.com', password: 'correct-password' });

    expect(res.status).toBe(200);
    const { token, user, account } = getAuthPayload(res);
    expect(token).toBeTruthy();
    expect(typeof token).toBe('string');

    expect(user).toMatchObject({
      id: 'user-1',
      email: 'test@example.com',
      displayName: 'Test User',
      role: 'workspace_admin',
      permissions: ['inbox.view', 'inbox.respond', 'team.manage'],
      superAdminStage: null,
      isSuperAdmin: false,
    });

    expect(account).toMatchObject({
      id: 'acct-1',
      name: 'TestCo',
      plan: 'growth',
      planStatus: 'active',
    });
    expect(account.limits).toEqual({
      channels: 5,
      conversationsPerDay: 500,
      users: 5,
      departments: 10,
      templates: 100,
      aiCredits: 300,
      storageMb: 2048,
      csvImportRows: 1000,
      features: ['unified_inbox', 'analytics', 'canned_responses', 'webhooks', 'csat', 'campaigns', 'ai_assist', 'integrations', 'csv_import', 'voice_calls', 'managed_discovery'],
    });
  });
});

describe('GET /api/auth/me', () => {
  let app: Express;
  let queryMock: MockQuery;

  beforeEach(async () => {
    vi.clearAllMocks();
    queryMock = vi.fn();
    mockAuthMiddleware.mockImplementation((req: any, _res: any, next: any) => {
      req.auth = req._injectedAuth ?? makeAuth();
      next();
    });
    app = await createApp(createPoolMock({ query: queryMock }));
  });

  it('returns 404 when user not found', async () => {
    queryMock.mockResolvedValueOnce({ rows: [] });

    const res = await request(app).get('/api/auth/me');

    expect(res.status).toBe(404);
    expect(res.body.error).toContain('not found');
  });

  it('returns 500 on DB error', async () => {
    queryMock.mockRejectedValueOnce(new Error('DB down'));

    const res = await request(app).get('/api/auth/me');

    expect(res.status).toBe(500);
    expect(res.body.error).toContain('Failed to fetch');
  });

  it('returns 200 with correct shape on success', async () => {
    queryMock.mockResolvedValueOnce({
      rows: [{
        id: 'user-1', email: 'test@example.com', display_name: 'Test User',
        role: 'admin', avatar_url: 'https://img.example.com/avatar.png',
        created_at: '2025-01-01T00:00:00Z',
      }],
    });

    const res = await request(app).get('/api/auth/me');

    expect(res.status).toBe(200);
    expect(res.body.user).toEqual({
      id: 'user-1',
      email: 'test@example.com',
      displayName: 'Test User',
      // Effective RBAC role from auth context (not the raw users.role column)
      role: 'workspace_admin',
      roleLabel: 'Workspace Admin',
      permissions: ['inbox.view', 'inbox.respond', 'team.manage'],
      superAdminStage: null,
      isSuperAdmin: false,
      canImpersonate: false,
      avatarUrl: 'https://img.example.com/avatar.png',
      createdAt: '2025-01-01T00:00:00Z',
    });
    expect(res.body.account).toMatchObject({
      id: 'acct-1',
      name: 'TestCo',
      plan: 'starter',
      planStatus: 'active',
    });
    expect(res.body.account.limits).toBeDefined();
    expect(res.body.account.limits.channels).toBe(1);
  });
});

describe('GET /api/auth/verify', () => {
  let app: Express;
  let queryMock: MockQuery;

  beforeEach(async () => {
    vi.clearAllMocks();
    queryMock = vi.fn();
    app = await createApp(createPoolMock({ query: queryMock }));
  });

  it('returns 400 when token is missing', async () => {
    const res = await request(app).get('/api/auth/verify');
    expect(res.status).toBe(400);
    expect(res.body.error).toContain('required');
  });

  it('returns 400 when token is not a string', async () => {
    const res = await request(app).get('/api/auth/verify?token=');
    expect(res.status).toBe(400);
    expect(res.body.error).toContain('required');
  });

  it('returns 404 when token is invalid or already used', async () => {
    queryMock.mockResolvedValueOnce({ rows: [] });

    const res = await request(app).get('/api/auth/verify?token=00000000-0000-0000-0000-000000000000');

    expect(res.status).toBe(404);
    expect(res.body.error).toContain('Invalid or expired');
  });

  it('returns 500 on DB error', async () => {
    queryMock.mockRejectedValueOnce(new Error('DB down'));

    const res = await request(app).get('/api/auth/verify?token=00000000-0000-0000-0000-000000000000');

    expect(res.status).toBe(500);
    expect(res.body.error).toContain('failed');
  });

  it('verifies user with valid token', async () => {
    queryMock.mockResolvedValueOnce({
      rows: [{ id: 'user-1', email: 'test@example.com' }],
    });

    const res = await request(app).get('/api/auth/verify?token=550e8400-e29b-41d4-a716-446655440000');

    expect(res.status).toBe(200);
    expect(res.body.message).toContain('verified');
    expect(res.body.email).toBe('test@example.com');
  });
});

describe('SSO stubs', () => {
  let app: Express;

  beforeEach(async () => {
    vi.clearAllMocks();
    app = await createApp();
  });

  it('returns a stub start response for google', async () => {
    const res = await request(app).get('/api/auth/sso/google/start');
    expect(res.status).toBe(200);
    expect(res.body.provider).toBe('google');
    expect(res.body.configured).toBe(false);
    expect(res.body.state).toBeTruthy();
  });

  it('returns a stub start response for microsoft and oidc', async () => {
    for (const provider of ['microsoft', 'oidc']) {
      const res = await request(app).get(`/api/auth/sso/${provider}/start`);
      expect(res.status).toBe(200);
      expect(res.body.provider).toBe(provider);
    }
  });

  it('rejects an unsupported provider', async () => {
    const res = await request(app).get('/api/auth/sso/slack/start');
    expect(res.status).toBe(400);
  });

  it('refuses AllPost SSO on standalone ConvoCX hosts (app.convocx.com / staging)', async () => {
    for (const host of ['app.convocx.com', 'staging.convocx.com']) {
      const start = await request(app).get('/api/auth/sso/allpost/start').set('Host', host);
      expect(start.status).toBe(200);
      expect(start.body.configured).toBe(false);
      expect(start.body.message).toMatch(/only available in the AllPost bundle/i);
      const cb = await request(app).get('/api/auth/sso/allpost/callback').set('Host', host);
      expect(cb.status).toBe(400);
      expect(cb.body.error).toMatch(/only available in the AllPost bundle/i);
    }
  });

  it('allows the AllPost SSO start route to proceed on the inbox.allpost.co bundle host', async () => {
    const res = await request(app).get('/api/auth/sso/allpost/start').set('Host', 'inbox.allpost.co');
    expect(res.status).toBe(200);
    expect(res.body.provider).toBe('allpost');
    expect(res.body.message).toMatch(/not configured/i);
  });

  it('returns 400 when callback has no code', async () => {
    const res = await request(app).get('/api/auth/sso/google/callback');
    expect(res.status).toBe(400);
    expect(res.body.error).toContain('code');
  });

  it('returns 501 stub for a callback with a code', async () => {
    const res = await request(app).get('/api/auth/sso/google/callback?code=abc123&state=xyz');
    expect(res.status).toBe(501);
    expect(res.body.received.code).toBe('abc123');
  });
});

describe('POST /api/auth/workspaces', () => {
  let app: Express;
  let queryMock: MockQuery;

  beforeEach(async () => {
    vi.clearAllMocks();
    queryMock = vi.fn();
    mockAuthMiddleware.mockImplementation((req: any, _res: any, next: any) => {
      req.auth = req._injectedAuth ?? makeAuth();
      next();
    });
    app = await createApp(createPoolMock({ query: queryMock }));
  });

  it('returns 422 when name is missing', async () => {
    const res = await request(app).post('/api/auth/workspaces').send({});
    expect(res.status).toBe(422);
  });

  it('creates a workspace and adds membership without moving the user', async () => {
    queryMock
      .mockResolvedValueOnce({}) // BEGIN
      .mockResolvedValueOnce({ rows: [{ id: 'acct-2', name: 'New Co' }] }) // INSERT account
      .mockResolvedValueOnce({ rows: [] }) // SELECT workspaces (ensureDefaultWorkspace)
      .mockResolvedValueOnce({ rows: [{ id: 'ws-2' }] }) // INSERT workspace
      .mockResolvedValueOnce({}) // UPDATE accounts.workspace_id
      .mockResolvedValueOnce({ rows: [] }) // INSERT home membership (backfill)
      .mockResolvedValueOnce({ rows: [] }) // INSERT new-workspace membership
      .mockResolvedValueOnce({ rows: [{ user_id: 'user-1' }] }) // trial_usages insert (eligible)
      .mockResolvedValueOnce({}); // COMMIT
    // getUserRbac queries
    queryMock
      .mockResolvedValueOnce({ rows: [{ role: 'workspace_admin' }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ permission_key: 'team.manage' }] });

    const res = await request(app)
      .post('/api/auth/workspaces')
      .send({ name: 'New Co' });

    expect(res.status).toBe(201);
    expect(res.body.workspace.id).toBe('acct-2');
    expect(res.body.workspace.name).toBe('New Co');
    expect(res.body.user.role).toBe('workspace_admin');
    expect(res.body.token).toBeTruthy();
    // The user's home account must NOT be reassigned (that read as a rename).
    expect(queryMock.mock.calls.some((c) => String(c[0]).includes('UPDATE users SET account_id'))).toBe(false);
    expect(queryMock.mock.calls.some((c) => String(c[0]).includes('INSERT INTO workspace_members'))).toBe(true);
  });
});
