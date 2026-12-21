import { describe, it, expect, vi, beforeEach } from 'vitest';
import express, { Express } from 'express';
import request from 'supertest';
import type { Pool } from 'pg';
import { clearPlanLimitsCacheForTests } from '../services/planLimits';

vi.mock('../config', () => ({
  config: {
    encryptionKey: 'a'.repeat(64),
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

// LEGAL: no external inbox mock - channels are native-only.

const mockAuthMiddleware = vi.fn();
vi.mock('../middleware/auth', () => ({
  authMiddleware: () => mockAuthMiddleware,
}));

vi.mock('../services/allpost', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/allpost')>();
  return {
    ...actual,
    createMixpostQueryFn: vi.fn(),
    providerUserIdForConvoxUser: vi.fn(),
    fetchAllpostSocialAccounts: vi.fn(),
    validateTelegramBotToken: vi.fn(),
  };
});

type MockQuery = ReturnType<typeof vi.fn>;

function createPoolMock(overrides?: { query?: MockQuery }): Pool {
  return {
    query: overrides?.query ?? vi.fn(),
    connect: vi.fn(),
    end: vi.fn(),
    on: vi.fn(),
    totalCount: 0,
    idleCount: 0,
    waitingCount: 0,
    options: {},
    version: '16',
  } as unknown as Pool;
}

const channelRow = (overrides?: Partial<Record<string, any>>) => ({
  id: 'ch-1',
  name: 'Test Channel',
  platform: 'whatsapp',
  platform_metadata: {},
  credentials: { phoneNumber: '+1234567890' },
  is_active: true,
  connection_status: 'connected',
  portal_inbox_id: 42,
  connection_error: null,
  last_connected_at: '2025-01-01T00:00:00Z',
  account_id: 'acct-1',
  created_at: '2025-01-01T00:00:00Z',
  updated_at: '2025-01-01T00:00:00Z',
  ...overrides,
});

const validWhatsappCredentials = {
  phoneNumber: '+1234567890',
  phoneNumberId: '106123456789',
  businessAccountId: '987654321',
  accessToken: 'EAA-test-access-token',
};

const validFacebookCredentials = {
  pageAccessToken: 'EAA-page-access-token',
  pageId: '101234567890',
};

const validInstagramCredentials = {
  pageAccessToken: 'EAA-page-access-token',
  pageId: '101234567890',
  instagramPageId: '17841400000000000',
};

const mappedChannel = {
  id: 'ch-1',
  name: 'Test Channel',
  platform: 'whatsapp',
  platformMetadata: {},
  isActive: true,
  connectionStatus: 'connected',
  portalInboxId: null, // LEGAL: external inbox removed; API always returns null
  connectionError: null,
  lastConnectedAt: '2025-01-01T00:00:00Z',
  createdAt: '2025-01-01T00:00:00Z',
  updatedAt: '2025-01-01T00:00:00Z',
};

async function createApp(pgMock?: Pool): Promise<Express> {
  const { channelsRouter } = await import('./channels');
  const app = express();
  app.use(express.json());
  app.locals.pg = pgMock ?? createPoolMock();
  app.use('/api/channels', channelsRouter);
  return app;
}

function injectAuth(app: Express) {
  mockAuthMiddleware.mockImplementation((req: any, _res: any, next: any) => {
    req.auth = {
      userId: 'user-1',
      userEmail: 'test@example.com',
      accountId: 'acct-1',
      accountName: 'TestCo',
      plan: { tier: 'business', status: 'active', level: 2 },
      createdAt: '2025-01-01T00:00:00Z',
      nextPaymentDate: null,
      subscriptionCode: null,
    };
    next();
  });
}

describe('GET /api/channels', () => {
  let app: Express;
  let queryMock: MockQuery;

  beforeEach(async () => {
    clearPlanLimitsCacheForTests();
    vi.clearAllMocks();
    queryMock = vi.fn();
    app = await createApp(createPoolMock({ query: queryMock }));
    injectAuth(app);
  });

  it('returns 200 with channels array', async () => {
    queryMock.mockResolvedValueOnce({ rows: [channelRow()] });

    const res = await request(app).get('/api/channels');

    expect(res.status).toBe(200);
    expect(res.body.channels).toHaveLength(1);
    expect(res.body.channels[0]).toMatchObject(mappedChannel);
  });

  it('returns empty array when no channels', async () => {
    queryMock.mockResolvedValueOnce({ rows: [] });

    const res = await request(app).get('/api/channels');

    expect(res.status).toBe(200);
    expect(res.body.channels).toEqual([]);
  });

  it('returns 500 on DB error', async () => {
    queryMock.mockRejectedValueOnce(new Error('DB down'));

    const res = await request(app).get('/api/channels');

    expect(res.status).toBe(500);
    expect(res.body.error).toContain('Failed to list');
  });
});

describe('GET /api/channels/status', () => {
  let app: Express;
  let queryMock: MockQuery;

  beforeEach(async () => {
    clearPlanLimitsCacheForTests();
    vi.clearAllMocks();
    queryMock = vi.fn();
    app = await createApp(createPoolMock({ query: queryMock }));
    injectAuth(app);
  });

  it('returns 200 with channels and status', async () => {
    queryMock.mockResolvedValueOnce({ rows: [channelRow()] });

    const res = await request(app).get('/api/channels/status');

    expect(res.status).toBe(200);
    expect(res.body.channels).toBeDefined();
  });

  it('returns 500 on DB error', async () => {
    queryMock.mockRejectedValueOnce(new Error('DB down'));

    const res = await request(app).get('/api/channels/status');

    expect(res.status).toBe(500);
  });
});

describe('GET /api/channels/platforms/list', () => {
  let app: Express;

  beforeEach(async () => {
    clearPlanLimitsCacheForTests();
    vi.clearAllMocks();
    app = await createApp();
    injectAuth(app);
  });

  it('returns 200 with 18 platform definitions (Mixpost parity)', async () => {
    const res = await request(app).get('/api/channels/platforms/list');

    expect(res.status).toBe(200);
    expect(res.body.platforms).toHaveLength(18);
    expect(res.body.platforms[0]).toHaveProperty('id');
    expect(res.body.platforms[0]).toHaveProperty('name');
    expect(res.body.platforms[0]).toHaveProperty('fields');
  });

  it('includes whatsapp and website platforms', async () => {
    const res = await request(app).get('/api/channels/platforms/list');

    const ids = res.body.platforms.map((p: any) => p.id);
    expect(ids).toContain('whatsapp');
    expect(ids).toContain('website');
    expect(ids).toContain('email');
  });
});

describe('GET /api/channels/:id', () => {
  let app: Express;
  let queryMock: MockQuery;

  beforeEach(async () => {
    clearPlanLimitsCacheForTests();
    vi.clearAllMocks();
    queryMock = vi.fn();
    app = await createApp(createPoolMock({ query: queryMock }));
    injectAuth(app);
  });

  it('returns 200 with channel shape', async () => {
    queryMock.mockResolvedValueOnce({ rows: [channelRow()] });

    const res = await request(app).get('/api/channels/ch-1');

    expect(res.status).toBe(200);
    expect(res.body.channel).toMatchObject(mappedChannel);
  });

  it('returns 404 when channel not found', async () => {
    queryMock.mockResolvedValueOnce({ rows: [] });

    const res = await request(app).get('/api/channels/nonexistent');

    expect(res.status).toBe(404);
    expect(res.body.error).toContain('not found');
  });

  it('returns 500 on DB error', async () => {
    queryMock.mockRejectedValueOnce(new Error('DB down'));

    const res = await request(app).get('/api/channels/ch-1');

    expect(res.status).toBe(500);
    expect(res.body.error).toContain('Failed to get');
  });
});

describe('POST /api/channels', () => {
  let app: Express;
  let queryMock: MockQuery;

  beforeEach(async () => {
    clearPlanLimitsCacheForTests();
    vi.clearAllMocks();
    queryMock = vi.fn();
    app = await createApp(createPoolMock({ query: queryMock }));
    injectAuth(app);
  });

  it('returns 422 when name is missing', async () => {
    const res = await request(app).post('/api/channels').send({ platform: 'whatsapp', credentials: { key: 'val' } });

    expect(res.status).toBe(422);
    expect(res.body.error).toBe('Validation failed');
    expect(res.body.details.some((d: any) => d.field === 'name')).toBe(true);
  });

  it('returns 422 when platform is missing', async () => {
    const res = await request(app).post('/api/channels').send({ name: 'My Channel' });

    expect(res.status).toBe(422);
    expect(res.body.error).toBe('Validation failed');
    expect(res.body.details.some((d: any) => d.field === 'platform')).toBe(true);
  });

  it('returns 422 for unsupported platform', async () => {
    const res = await request(app).post('/api/channels').send({ name: 'Test', platform: 'discord', credentials: { key: 'val' } });

    expect(res.status).toBe(422);
    expect(res.body.error).toBe('Validation failed');
    const platformErr = res.body.details.find((d: any) => d.field === 'platform');
    expect(platformErr).toBeDefined();
    expect(platformErr.message).toContain('Unsupported platform');
  });

  it('returns 422 when credentials missing for non-website', async () => {
    const res = await request(app).post('/api/channels').send({ name: 'Test', platform: 'whatsapp' });

    expect(res.status).toBe(422);
    expect(res.body.error).toBe('Validation failed');
    expect(res.body.details.some((d: any) => d.field === 'credentials')).toBe(true);
  });

  it('returns 422 when whatsapp credentials are empty', async () => {
    const res = await request(app).post('/api/channels').send({ name: 'Test', platform: 'whatsapp', credentials: {} });

    expect(res.status).toBe(422);
    const fields = res.body.details.map((d: any) => d.field);
    for (const key of ['accessToken', 'phoneNumberId', 'businessAccountId', 'phoneNumber']) {
      expect(fields).toContain(`credentials.${key}`);
    }
  });

  it('returns 422 when whatsapp credentials missing accessToken', async () => {
    const res = await request(app).post('/api/channels').send({
      name: 'Test',
      platform: 'whatsapp',
      credentials: { phoneNumber: '+1', phoneNumberId: '1', businessAccountId: '2' },
    });

    expect(res.status).toBe(422);
    expect(res.body.details.some((d: any) => d.field === 'credentials.accessToken')).toBe(true);
  });

  it('returns 422 when facebook (Messenger) credentials missing pageAccessToken', async () => {
    const res = await request(app).post('/api/channels').send({
      name: 'Test',
      platform: 'facebook',
      credentials: { pageId: '101234567890' },
    });

    expect(res.status).toBe(422);
    expect(res.body.details.some((d: any) => d.field === 'credentials.pageAccessToken')).toBe(true);
  });

  it('returns 422 when instagram credentials missing instagramPageId', async () => {
    const res = await request(app).post('/api/channels').send({
      name: 'Test',
      platform: 'instagram',
      credentials: { pageAccessToken: 'tok', pageId: '101234567890' },
    });

    expect(res.status).toBe(422);
    expect(res.body.details.some((d: any) => d.field === 'credentials.instagramPageId')).toBe(true);
  });

  it('returns 201 for whatsapp with valid credentials', async () => {
    queryMock
      .mockResolvedValueOnce({ rows: [{}] }) // plan-limits lookup
      .mockResolvedValueOnce({ rows: [{ limits_override: {}, ai_credits_grant: 0 }] }) // account override lookup
      .mockResolvedValueOnce({ rows: [{ count: 0 }] })
      .mockResolvedValueOnce({ rows: [channelRow({ name: 'WhatsApp Channel', platform: 'whatsapp' })] });

    const res = await request(app).post('/api/channels').send({
      name: 'WhatsApp Channel',
      platform: 'whatsapp',
      credentials: validWhatsappCredentials,
    });

    expect(res.status).toBe(201);
    expect(res.body.channel).toMatchObject({ name: 'WhatsApp Channel', platform: 'whatsapp' });
  });

  it('returns 201 for website without credentials', async () => {
    queryMock
      .mockResolvedValueOnce({ rows: [{}] }) // plan-limits lookup
      .mockResolvedValueOnce({ rows: [{ limits_override: {}, ai_credits_grant: 0 }] }) // account override lookup
      .mockResolvedValueOnce({ rows: [{ count: 0 }] })
      .mockResolvedValueOnce({ rows: [channelRow({ name: 'Web Widget', platform: 'website', credentials: null, portal_inbox_id: null, connection_status: 'disconnected' })] });

    const res = await request(app).post('/api/channels').send({ name: 'Web Widget', platform: 'website' });

    expect(res.status).toBe(201);
    expect(res.body.channel).toMatchObject({ name: 'Web Widget', platform: 'website' });
  });

  it('returns 402 when plan limit exceeded (starter)', async () => {
    mockAuthMiddleware.mockImplementation((req: any, _res: any, next: any) => {
      req.auth = {
        userId: 'user-1', userEmail: 'test@example.com', accountId: 'acct-1',
        accountName: 'TestCo', plan: { tier: 'starter', status: 'active', level: 0 },
        createdAt: '2025-01-01T00:00:00Z', nextPaymentDate: null, subscriptionCode: null,
      };
      next();
    });
    queryMock
      .mockResolvedValueOnce({ rows: [{}] }) // plan-limits lookup (defaults: starter channels=1)
      .mockResolvedValueOnce({ rows: [{ limits_override: {}, ai_credits_grant: 0 }] }) // account override lookup
      .mockResolvedValueOnce({ rows: [{ count: 1 }] });

    const res = await request(app).post('/api/channels').send({ name: 'Test', platform: 'whatsapp', credentials: validWhatsappCredentials });

    expect(res.status).toBe(402);
    expect(res.body.error).toContain('Upgrade');
    expect(res.body.limit).toBe(1);
  });

  it('returns 500 on DB error', async () => {
    queryMock.mockRejectedValueOnce(new Error('DB down'));

    const res = await request(app).post('/api/channels').send({ name: 'Test', platform: 'whatsapp', credentials: validWhatsappCredentials });

    expect(res.status).toBe(500);
    expect(res.body.error).toContain('Failed to create');
  });
});

describe('PATCH /api/channels/:id', () => {
  let app: Express;
  let queryMock: MockQuery;

  beforeEach(async () => {
    clearPlanLimitsCacheForTests();
    vi.clearAllMocks();
    queryMock = vi.fn();
    app = await createApp(createPoolMock({ query: queryMock }));
    injectAuth(app);
  });

  it('returns 404 when channel not found', async () => {
    queryMock.mockResolvedValueOnce({ rows: [] });

    const res = await request(app).patch('/api/channels/nonexistent').send({ name: 'New Name' });

    expect(res.status).toBe(404);
    expect(res.body.error).toContain('not found');
  });

  it('returns 200 with updated channel on name change', async () => {
    queryMock
      .mockResolvedValueOnce({ rows: [channelRow()] })
      .mockResolvedValueOnce({ rows: [channelRow({ name: 'Updated Name' })] });

    const res = await request(app).patch('/api/channels/ch-1').send({ name: 'Updated Name' });

    expect(res.status).toBe(200);
    expect(res.body.channel.name).toBe('Updated Name');
  });

  it('returns 500 on DB error', async () => {
    queryMock.mockRejectedValueOnce(new Error('DB down'));

    const res = await request(app).patch('/api/channels/ch-1').send({ name: 'New Name' });

    expect(res.status).toBe(500);
    expect(res.body.error).toContain('Failed to update');
  });
});

describe('DELETE /api/channels/:id', () => {
  let app: Express;
  let queryMock: MockQuery;

  beforeEach(async () => {
    clearPlanLimitsCacheForTests();
    vi.clearAllMocks();
    queryMock = vi.fn();
    app = await createApp(createPoolMock({ query: queryMock }));
    injectAuth(app);
  });

  it('returns 404 when channel not found', async () => {
    queryMock.mockResolvedValueOnce({ rows: [] });

    const res = await request(app).delete('/api/channels/nonexistent');

    expect(res.status).toBe(404);
    expect(res.body.error).toContain('not found');
  });

  it('returns 200 with deleted true and hard-deletes the row (Mixpost parity)', async () => {
    queryMock
      .mockResolvedValueOnce({ rows: [channelRow()] })
      .mockResolvedValueOnce({ rows: [] });

    const res = await request(app).delete('/api/channels/ch-1');

    expect(res.status).toBe(200);
    expect(res.body.deleted).toBe(true);
    const deleteSql = String(queryMock.mock.calls[1]?.[0] ?? '');
    expect(deleteSql).toContain('DELETE FROM channels');
  });

  it('returns 500 on DB error', async () => {
    queryMock.mockRejectedValueOnce(new Error('DB down'));

    const res = await request(app).delete('/api/channels/ch-1');

    expect(res.status).toBe(500);
    expect(res.body.error).toContain('Failed to disconnect');
  });
});

describe('POST /api/channels/:id/reconnect', () => {
  let app: Express;
  let queryMock: MockQuery;

  beforeEach(async () => {
    clearPlanLimitsCacheForTests();
    vi.clearAllMocks();
    queryMock = vi.fn();
    app = await createApp(createPoolMock({ query: queryMock }));
    injectAuth(app);
  });

  it('returns 404 when channel not found', async () => {
    queryMock.mockResolvedValueOnce({ rows: [] });

    const res = await request(app).post('/api/channels/nonexistent/reconnect');

    expect(res.status).toBe(404);
    expect(res.body.error).toContain('not found');
  });

  it('returns 500 on DB error', async () => {
    queryMock.mockRejectedValueOnce(new Error('DB down'));

    const res = await request(app).post('/api/channels/ch-1/reconnect');

    expect(res.status).toBe(500);
    expect(res.body.error).toContain('Failed to reconnect');
  });
});

describe('GET /api/channels/:id/health', () => {
  let app: Express;
  let queryMock: MockQuery;

  beforeEach(async () => {
    clearPlanLimitsCacheForTests();
    vi.clearAllMocks();
    queryMock = vi.fn();
    app = await createApp(createPoolMock({ query: queryMock }));
    injectAuth(app);
  });

  it('returns 404 when channel not found', async () => {
    queryMock.mockResolvedValueOnce({ rows: [] });

    const res = await request(app).get('/api/channels/nonexistent/health');

    expect(res.status).toBe(404);
    expect(res.body.error).toContain('not found');
  });

  it('returns 200 with native connection status', async () => {
    queryMock.mockResolvedValueOnce({ rows: [channelRow({ portal_inbox_id: null })] });

    const res = await request(app).get('/api/channels/ch-1/health');

    expect(res.status).toBe(200);
    expect(res.body.connected).toBe(true);
    expect(res.body.status).toBe('connected');
  });
});

describe('GET /api/channels/allpost-accounts', () => {
  it('403s when AllPost SSO was never linked', async () => {
    const { providerUserIdForConvoxUser } = await import('../services/allpost');
    (providerUserIdForConvoxUser as ReturnType<typeof vi.fn>).mockResolvedValueOnce(null);
    const app = await createApp();
    injectAuth(app);

    const res = await request(app).get('/api/channels/allpost-accounts');

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('ALLPOST_NOT_LINKED');
  });

  it('lists borrowable accounts with capability flags and admin gate', async () => {
    const allpost = await import('../services/allpost');
    (allpost.providerUserIdForConvoxUser as ReturnType<typeof vi.fn>).mockResolvedValueOnce('5');
    (allpost.fetchAllpostSocialAccounts as ReturnType<typeof vi.fn>).mockResolvedValueOnce([
      {
        uuid: 'a-1', workspaceUuid: 'w-1', name: 'Bluespace', username: 'bluespace',
        provider: 'facebook_page', providerId: '109', avatarUrl: 'https://x/a.jpg', authorized: true,
      },
      {
        uuid: 't-1', workspaceUuid: 'w-1', name: 'Replies', username: null,
        provider: 'threads', providerId: 'TH1', avatarUrl: null, authorized: true,
      },
    ]);
    const queryMock = vi.fn(async () => ({ rows: [] }));
    const app = await createApp(createPoolMock({ query: queryMock }));
    injectAuth(app);

    const res = await request(app).get('/api/channels/allpost-accounts');

    expect(res.status).toBe(200);
    const [fb, th] = res.body.accounts;
    expect(fb.platform).toBe('facebook');
    expect(fb.borrowable).toBe(true);
    expect(fb.inboxCapable).toBe(true);
    expect(th.platform).toBe('threads');
    expect(th.inboxCapable).toBe(true);
    expect(th.borrowable).toBe(true);
    expect(String(th.capabilityNote)).toMatch(/Replies/);
  });

  it('marks admin-disabled platforms as not borrowable', async () => {
    const allpost = await import('../services/allpost');
    (allpost.providerUserIdForConvoxUser as ReturnType<typeof vi.fn>).mockResolvedValueOnce('5');
    (allpost.fetchAllpostSocialAccounts as ReturnType<typeof vi.fn>).mockResolvedValueOnce([
      {
        uuid: 'a-1', workspaceUuid: 'w-1', name: 'Bluespace', username: 'bluespace',
        provider: 'facebook_page', providerId: '109', avatarUrl: null, authorized: true,
      },
    ]);
    const queryMock = vi.fn(async () => ({ rows: [{ key: 'channel.facebook.enabled', value: 'false' }] }));
    const app = await createApp(createPoolMock({ query: queryMock }));
    injectAuth(app);

    const res = await request(app).get('/api/channels/allpost-accounts');

    expect(res.status).toBe(200);
    expect(res.body.accounts[0].adminEnabled).toBe(false);
    expect(res.body.accounts[0].borrowable).toBe(false);
  });
});

describe('POST /api/channels/allpost-link', () => {
  const q = (rows: any[]) => ({ rows });

  it('links a borrowed account into a native channel row', async () => {
    const allpost = await import('../services/allpost');
    (allpost.providerUserIdForConvoxUser as ReturnType<typeof vi.fn>).mockResolvedValueOnce('5');
    (allpost.fetchAllpostSocialAccounts as ReturnType<typeof vi.fn>).mockResolvedValueOnce([
      {
        uuid: 'a-1', workspaceUuid: 'w-9', name: 'Bluespace', username: 'bluespace',
        provider: 'facebook_page', providerId: '109', avatarUrl: null, authorized: true,
      },
    ]);
    const queryMock = vi.fn()
      .mockResolvedValueOnce({ rows: [] }) // channel.facebook.enabled gate: no setting
      .mockResolvedValueOnce({ rows: [] }) // idempotency check: no existing row
      .mockResolvedValueOnce({
        rows: [
          {
            id: 'ch-9',
            name: 'Bluespace',
            platform: 'facebook',
            platform_metadata: { borrowed: true },
            credentials: {},
            is_active: true,
            connection_status: 'connected',
            portal_inbox_id: null,
            connection_error: null,
            last_connected_at: new Date().toISOString(),
            account_id: 'acct-1',
            workspace_id: null,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          },
        ],
      });
    const app = await createApp(createPoolMock({ query: queryMock }));
    injectAuth(app);

    const res = await request(app)
      .post('/api/channels/allpost-link')
      .send({ mixpostAccountUuid: 'a-1' });

    expect(res.status).toBe(201);
    expect(res.body.channel.name).toBe('Bluespace');
    expect(res.body.reused).toBe(false);
    const insertSql = queryMock.mock.calls[2][0] as string;
    expect(insertSql).toContain('platform_metadata');
    const insertParams = queryMock.mock.calls[2][1] as unknown[];
    expect(String(insertParams[2])).toContain('mixpostAccountUuid');
  });

  it('reuses the row when the same account is linked twice', async () => {
    const allpost = await import('../services/allpost');
    (allpost.providerUserIdForConvoxUser as ReturnType<typeof vi.fn>).mockResolvedValueOnce('5');
    (allpost.fetchAllpostSocialAccounts as ReturnType<typeof vi.fn>).mockResolvedValueOnce([
      {
        uuid: 'a-1', workspaceUuid: 'w-9', name: 'Bluespace', username: 'x',
        provider: 'facebook_page', providerId: '109', avatarUrl: null, authorized: true,
      },
    ]);
    const queryMock = vi.fn()
      .mockResolvedValueOnce({ rows: [] }) // channel.facebook.enabled gate: no setting
      .mockResolvedValueOnce(q([channelRow()]));
    const app = await createApp(createPoolMock({ query: queryMock }));
    injectAuth(app);

    const res = await request(app)
      .post('/api/channels/allpost-link')
      .send({ mixpostAccountUuid: 'a-1', name: 'Custom' });

    expect(res.status).toBe(200);
    expect(res.body.reused).toBe(true);
  });

  it('422s an unauthorized source with a Manage-in-AllPost path', async () => {
    const allpost = await import('../services/allpost');
    (allpost.providerUserIdForConvoxUser as ReturnType<typeof vi.fn>).mockResolvedValueOnce('5');
    (allpost.fetchAllpostSocialAccounts as ReturnType<typeof vi.fn>).mockResolvedValueOnce([
      {
        uuid: 'a-2', workspaceUuid: 'w-9', name: 'Stale', username: null,
        provider: 'instagram', providerId: '9', avatarUrl: null, authorized: false,
      },
    ]);
    const app = await createApp();
    injectAuth(app);

    const res = await request(app)
      .post('/api/channels/allpost-link')
      .send({ mixpostAccountUuid: 'a-2' });

    expect(res.status).toBe(422);
    expect(res.body.code).toBe('SOURCE_UNAUTHORIZED');
    expect(res.body.manageUrl).toContain('app.allpost.co');
  });

  it('422s validation failures (never 500s on malformed input)', async () => {
    const app = await createApp();
    injectAuth(app);

    const res = await request(app).post('/api/channels/allpost-link').send({});

    expect(res.status).toBe(422);
    expect(res.body.code).toBe('VALIDATION_ERROR');
  });

  it('403s link attempts without an SSO link', async () => {
    const allpost = await import('../services/allpost');
    (allpost.providerUserIdForConvoxUser as ReturnType<typeof vi.fn>).mockResolvedValueOnce(null);
    const app = await createApp();
    injectAuth(app);

    const res = await request(app)
      .post('/api/channels/allpost-link')
      .send({ mixpostAccountUuid: 'a-1' });

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('ALLPOST_NOT_LINKED');
  });
});


describe('POST /api/channels — Telegram token gate (Dec 2026)', () => {
  let app: Express;
  let queryMock: MockQuery;

  beforeEach(async () => {
    clearPlanLimitsCacheForTests();
    vi.clearAllMocks();
    queryMock = vi.fn().mockResolvedValue({ rows: [{ count: 0 }] });
    app = await createApp(createPoolMock({ query: queryMock }));
    injectAuth(app);
  });

  it('422s a rejected bot token instead of creating a dead channel', async () => {
    const { validateTelegramBotToken } = await import('../services/allpost');
    (validateTelegramBotToken as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      valid: false, reachable: true, error: 'Unauthorized: bot token invalid',
    });

    const res = await request(app)
      .post('/api/channels')
      .send({ name: 'T', platform: 'telegram', credentials: { botToken: 'bad-token' } });

    expect(res.status).toBe(422);
    expect(res.body.code).toBe('TELEGRAM_TOKEN_INVALID');
    expect(queryMock.mock.calls.some(([sql]) => String(sql).includes('INSERT INTO channels'))).toBe(false);
  });

  it('409s when the same Telegram bot is already connected', async () => {
    const { validateTelegramBotToken } = await import('../services/allpost');
    (validateTelegramBotToken as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      valid: true, reachable: true, botId: 1, botUsername: 'b', botName: 'B',
    });
    queryMock.mockImplementation(async (sql: string) => {
      if (sql.includes("platform = 'telegram'") && sql.includes('COALESCE(platform_metadata')) {
        return {
          rows: [{
            id: 'ch-existing', name: 'Existing Telegram', account_id: 'acct-1', workspace_id: null,
            credentials: { botToken: 'good-token' }, platform_metadata: { botId: 1 },
          }],
        };
      }
      if (sql.includes('COUNT(*)::int AS count FROM channels')) return { rows: [{ count: 0 }] };
      if (sql.includes('INSERT INTO channels')) throw new Error('duplicate should not be inserted');
      return { rows: [] };
    });

    const res = await request(app)
      .post('/api/channels')
      .send({ name: 'T2', platform: 'telegram', credentials: { botToken: 'good-token' } });

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('TELEGRAM_BOT_ALREADY_CONNECTED');
    expect(res.body.existingChannelId).toBe('ch-existing');
  });

  it('creates the channel when Telegram accepts the token', async () => {
    const { validateTelegramBotToken } = await import('../services/allpost');
    (validateTelegramBotToken as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      valid: true, reachable: true, botId: 1, botUsername: 'b', botName: 'B',
    });
    queryMock
      .mockResolvedValueOnce({ rows: [{ count: 0 }] })
      .mockResolvedValueOnce({
        rows: [{
          id: 'ch-t', name: 'T', platform: 'telegram',
          platform_metadata: { botUsername: 'b' }, credentials: {},
          is_active: true, connection_status: 'connected', portal_inbox_id: null,
          connection_error: null, last_connected_at: new Date().toISOString(),
          account_id: 'acct-1', workspace_id: null,
          created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
        }],
      });

    const res = await request(app)
      .post('/api/channels')
      .send({ name: 'T', platform: 'telegram', credentials: { botToken: 'good-token' } });

    expect(res.status).toBe(201);
  });
});
