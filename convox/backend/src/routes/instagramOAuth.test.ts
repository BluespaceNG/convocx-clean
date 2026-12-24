import { describe, it, expect, vi, beforeEach } from 'vitest';
import express, { Express } from 'express';
import request from 'supertest';

const mockConfig = vi.hoisted(() => ({
  instagram: {
    appId: 'IG_APP_ID',
    appSecret: 'IG_APP_SECRET',
    apiVersion: 'v27.0',
    redirectUri: 'https://staging.convocx.com/api/channels/oauth/instagram/callback',
    allowedHosts: ['staging.convocx.com'],
  },
  meta: { apiVersion: 'v27.0' },
  jwt: { secret: 'test-secret-at-least-32-chars-long!!' },
  frontendUrl: 'https://app.convocx.com',
}));

vi.mock('../config', () => ({ config: mockConfig }));
vi.mock('../config/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

const mockAuthMiddleware = vi.hoisted(() => vi.fn());
vi.mock('../middleware/auth', () => ({ authMiddleware: () => mockAuthMiddleware }));

vi.mock('../services/oauthSettings', () => ({
  isChannelOAuthEnabled: vi.fn(async () => true),
}));

vi.mock('../services/instagramLogin', () => ({
  isInstagramLoginConfigured: vi.fn(() => true),
  buildInstagramLoginAuthorizeUrl: vi.fn((state: string, redirectUri: string) => `https://www.instagram.com/oauth/authorize?client_id=IG_APP_ID&state=${state}&redirect_uri=${encodeURIComponent(redirectUri)}`),
  exchangeInstagramLoginCode: vi.fn(),
  exchangeInstagramLoginLongLivedToken: vi.fn(),
  getInstagramLoginProfile: vi.fn(),
  subscribeInstagramAccountToApp: vi.fn(async () => true),
}));

vi.mock('../utils/crypto', () => ({
  encryptCredentials: (c: Record<string, unknown>) => ({ _enc: JSON.stringify(c) }),
}));

const mockUpsert = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('../services/channelUpsert', () => ({ upsertOAuthChannel: mockUpsert }));

import * as instagramLogin from '../services/instagramLogin';
import * as oauthSettings from '../services/oauthSettings';
import { instagramOAuthRouter } from './instagramOAuth';

function createApp(): Express {
  const app = express();
  app.use(express.json());
  app.use('/api/channels/oauth', instagramOAuthRouter);
  return app;
}

function injectAuth(app: Express, db?: { connect: ReturnType<typeof vi.fn>; query: ReturnType<typeof vi.fn> }) {
  mockAuthMiddleware.mockImplementation((req: any, _res: any, next: any) => {
    req.auth = {
      userId: 'user-1', userEmail: 'test@example.com', accountId: 'acct-1', accountName: 'TestCo',
      workspaceId: 'ws-1', plan: { tier: 'business', status: 'active', level: 2 },
      role: 'admin', permissions: ['*'],
    };
    if (db) req.db = db;
    next();
  });
  if (db) app.locals.pg = db;
}

function pgMock() {
  const clientQuery = vi.fn(async () => ({ rows: [] }));
  const client = { query: clientQuery, release: vi.fn() };
  const pg = {
    connect: vi.fn(async () => client),
    query: vi.fn(async () => ({ rows: [] })),
  };
  return { pg, client, clientQuery };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(oauthSettings.isChannelOAuthEnabled).mockResolvedValue(true);
  vi.mocked(instagramLogin.isInstagramLoginConfigured).mockReturnValue(true);
});

describe('instagramOAuthRouter', () => {
  describe('POST /instagram/authorize', () => {
    it('returns an Instagram Login authorize URL when configured', async () => {
      const app = createApp();
      injectAuth(app);
      const res = await request(app).post('/api/channels/oauth/instagram/authorize').send({ platform: 'instagram' });
      expect(res.status).toBe(200);
      expect(res.body.platform).toBe('instagram');
      expect(res.body.connectionMethod).toBe('instagram_login');
      expect(res.body.url).toContain('https://www.instagram.com/oauth/authorize');
      expect(res.body.url).toContain('client_id=IG_APP_ID');
      expect(instagramLogin.buildInstagramLoginAuthorizeUrl).toHaveBeenCalledWith(
        expect.any(String),
        'https://staging.convocx.com/api/channels/oauth/instagram/callback',
      );
    });

    it('returns 403 OAUTH_DISABLED when deactivated in Services', async () => {
      vi.mocked(oauthSettings.isChannelOAuthEnabled).mockResolvedValue(false);
      const app = createApp();
      injectAuth(app);
      const res = await request(app).post('/api/channels/oauth/instagram/authorize').send({ platform: 'instagram' });
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('OAUTH_DISABLED');
    });

    it('returns 503 when Instagram Login app credentials are missing', async () => {
      vi.mocked(instagramLogin.isInstagramLoginConfigured).mockReturnValue(false);
      const app = createApp();
      injectAuth(app);
      const res = await request(app).post('/api/channels/oauth/instagram/authorize').send({ platform: 'instagram' });
      expect(res.status).toBe(503);
      expect(res.body.code).toBe('INSTAGRAM_LOGIN_NOT_CONFIGURED');
    });
  });

  describe('GET /instagram/status', () => {
    it('reports standalone configured/active state', async () => {
      const app = createApp();
      injectAuth(app);
      const res = await request(app).get('/api/channels/oauth/instagram/status');
      expect(res.status).toBe(200);
      expect(res.body.connectionMethod).toBe('instagram_login');
      expect(res.body.active).toBe(true);
      expect(res.body.configured).toBe(true);
    });
  });

  describe('GET /instagram/callback', () => {
    it('connects a standalone Instagram channel and subscribes it to webhooks', async () => {
      vi.mocked(instagramLogin.exchangeInstagramLoginCode).mockResolvedValue({
        accessToken: 'short', userId: '1784', permissions: ['instagram_business_basic', 'instagram_business_manage_messages'],
      });
      vi.mocked(instagramLogin.exchangeInstagramLoginLongLivedToken).mockResolvedValue({ accessToken: 'long', expiresIn: 5183944 });
      vi.mocked(instagramLogin.getInstagramLoginProfile).mockResolvedValue({
        id: '1784', username: 'ada.store', name: 'Ada Store', profilePictureUrl: 'https://cdn/x.jpg',
      });
      const { pg } = pgMock();
      const app = createApp();
      app.locals.pg = pg;
      const authorize = await request(app).post('/api/channels/oauth/instagram/authorize')
        .set('Host', 'staging.convocx.com').send({ platform: 'instagram' });
      const state = new URL(authorize.body.url).searchParams.get('state')!;
      const res = await request(app).get('/api/channels/oauth/instagram/callback')
        .set('Host', 'staging.convocx.com')
        .query({ code: 'the-code', state });
      expect(res.status).toBe(302);
      expect(res.headers.location).toBe('https://staging.convocx.com/#/channels?meta=connected&platform=instagram_standalone');
      expect(mockUpsert).toHaveBeenCalledWith(expect.objectContaining({
        platform: 'instagram',
        name: 'Instagram (standalone) — @ada.store',
        identityKey: 'pageId',
        metadata: expect.objectContaining({
          connectionMethod: 'instagram_login',
          instagramLogin: true,
          pageId: '1784',
          instagramAccountId: '1784',
          instagramUsername: 'ada.store',
        }),
        encryptedCredentials: expect.objectContaining({ _enc: expect.stringContaining('"instagramLogin":"true"') }),
      }));
      expect(instagramLogin.subscribeInstagramAccountToApp).toHaveBeenCalledWith('1784', 'long');
    });

    it('redirects back with denied reason on user cancel', async () => {
      const app = createApp();
      const res = await request(app).get('/api/channels/oauth/instagram/callback')
        .set('Host', 'staging.convocx.com')
        .query({ error: 'access_denied', error_description: 'User denied' });
      expect(res.status).toBe(302);
      expect(res.headers.location).toContain('meta=denied&reason=User%20denied');
    });
  });
});
