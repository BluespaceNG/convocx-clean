import { describe, it, expect, vi, beforeEach } from 'vitest';
import express, { Express } from 'express';
import request from 'supertest';
import type { Pool } from 'pg';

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
    vi.clearAllMocks();
    app = await createApp();
    injectAuth(app);
  });

  it('returns 200 with 11 platform definitions', async () => {
    const res = await request(app).get('/api/channels/platforms/list');

    expect(res.status).toBe(200);
    expect(res.body.platforms).toHaveLength(11);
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
    queryMock.mockResolvedValueOnce({ rows: [{ count: 1 }] });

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

  it('returns 200 with disconnected true on success', async () => {
    queryMock
      .mockResolvedValueOnce({ rows: [channelRow()] })
      .mockResolvedValueOnce({ rows: [] });

    const res = await request(app).delete('/api/channels/ch-1');

    expect(res.status).toBe(200);
    expect(res.body.disconnected).toBe(true);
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
