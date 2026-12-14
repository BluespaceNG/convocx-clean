import { describe, it, expect, vi, beforeEach } from 'vitest';
import express, { Express } from 'express';
import request from 'supertest';

const mockConfig = vi.hoisted(() => ({
  meta: {
    appId: 'META_APP_ID',
    appSecret: 'META_APP_SECRET',
    apiVersion: 'v21.0',
    redirectUri: 'https://staging.convocx.com/api/channels/oauth/callback',
    webhookVerifyToken: 'verify-token',
    appVerificationStatus: 'pending',
  },
  jwt: { secret: 'test-secret-at-least-32-chars-long!!' },
  frontendUrl: 'https://app.convocx.com',
}));

vi.mock('../config', () => ({ config: mockConfig }));

vi.mock('../config/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

vi.mock('../services/metaGraph', () => ({
  isMetaConfigured: vi.fn(),
  getAppVerificationStatus: vi.fn(),
  buildInstagramAuthorizeUrl: vi.fn(),
  exchangeCodeForToken: vi.fn(),
  exchangeForLongLivedToken: vi.fn(),
  getUserPages: vi.fn(),
  getInstagramBusinessAccount: vi.fn(),
  getGrantedScopes: vi.fn(),
}));

// LEGAL: no external inbox mock - OAuth channels are native-only.


vi.mock('../utils/crypto', () => ({
  encryptCredentials: (c: Record<string, unknown>) => ({ _enc: JSON.stringify(c) }),
}));

const mockAuthMiddleware = vi.hoisted(() => vi.fn());
vi.mock('../middleware/auth', () => ({ authMiddleware: () => mockAuthMiddleware }));

import * as metaGraph from '../services/metaGraph';
import { metaOAuthRouter } from './metaOAuth';

function createApp(): Express {
  const app = express();
  app.use(express.json());
  app.use('/api/channels/oauth', metaOAuthRouter);
  return app;
}

function injectAuth(app: Express) {
  mockAuthMiddleware.mockImplementation((req: any, _res: any, next: any) => {
    req.auth = {
      userId: 'user-1',
      userEmail: 'test@example.com',
      accountId: 'acct-1',
      accountName: 'TestCo',
      workspaceId: 'ws-1',
      plan: { tier: 'business', status: 'active', level: 2 },
      createdAt: '2025-01-01T00:00:00Z',
      nextPaymentDate: null,
      subscriptionCode: null,
      role: 'admin',
      roleLabel: 'Admin',
      permissions: ['*'],
      superAdminStage: null,
      isSuperAdmin: false,
      canImpersonate: false,
      impersonatedBy: null,
      impersonatedAt: null,
    };
    next();
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('metaOAuthRouter', () => {
  describe('POST /authorize', () => {
    it('returns a Meta authorize URL when configured', async () => {
      vi.mocked(metaGraph.isMetaConfigured).mockReturnValue(true);
      vi.mocked(metaGraph.buildInstagramAuthorizeUrl).mockReturnValue('https://www.facebook.com/dialog/oauth?...');

      const app = createApp();
      injectAuth(app);

      const res = await request(app).post('/api/channels/oauth/authorize').send({ platform: 'instagram' });

      expect(res.status).toBe(200);
      expect(res.body.platform).toBe('instagram');
      expect(res.body.url).toContain('https://www.facebook.com/dialog/oauth');
      // Per-host callback with legacy fallback (supertest host is not allowlisted).
      expect(metaGraph.buildInstagramAuthorizeUrl).toHaveBeenCalledWith(
        expect.any(String),
        'https://staging.convocx.com/api/channels/oauth/callback',
      );
    });

    it('returns 503 when Meta is not configured', async () => {
      vi.mocked(metaGraph.isMetaConfigured).mockReturnValue(false);

      const app = createApp();
      injectAuth(app);

      const res = await request(app).post('/api/channels/oauth/authorize').send({ platform: 'instagram' });

      expect(res.status).toBe(503);
      expect(res.body.code).toBe('META_NOT_CONFIGURED');
    });

    it('rejects unsupported platform with 422', async () => {
      vi.mocked(metaGraph.isMetaConfigured).mockReturnValue(true);
      const app = createApp();
      injectAuth(app);

      const res = await request(app).post('/api/channels/oauth/authorize').send({ platform: 'whatsapp' });

      expect(res.status).toBe(422);
    });
  });

  describe('GET /status', () => {
    it('returns app verification status', async () => {
      vi.mocked(metaGraph.getAppVerificationStatus).mockReturnValue({
        status: 'pending',
        configured: true,
        note: 'pending note',
      });
      vi.mocked(metaGraph.isMetaConfigured).mockReturnValue(true);
      vi.mocked(metaGraph.buildInstagramAuthorizeUrl).mockReturnValue('https://www.facebook.com/dialog/oauth?...');

      const app = createApp();
      injectAuth(app);

      const res = await request(app).get('/api/channels/oauth/status');

      expect(res.status).toBe(200);
      expect(res.body.status).toBe('pending');
      expect(res.body.configured).toBe(true);
    });
  });

  describe('GET /callback', () => {
    it('redirects to channels with connected flag after successful connect', async () => {
      vi.mocked(metaGraph.exchangeCodeForToken).mockResolvedValue({ access_token: 'short' } as any);
      vi.mocked(metaGraph.exchangeForLongLivedToken).mockResolvedValue({ access_token: 'long' } as any);
      vi.mocked(metaGraph.getUserPages).mockResolvedValue([
        { id: 'page-1', name: 'ConvoCX', accessToken: 'page-token', instagramBusinessAccount: { id: 'ig-1', username: 'convocx' } },
      ]);
      vi.mocked(metaGraph.getInstagramBusinessAccount).mockResolvedValue({ id: 'ig-1', username: 'convocx' });
      vi.mocked(metaGraph.getGrantedScopes).mockResolvedValue(['instagram_basic', 'instagram_manage_messages']);

      const queries: Array<{ sql: string; params: unknown[] }> = [];
      const app = createApp();
      app.locals.pg = {
        connect: () => Promise.resolve({
          query: vi.fn(async (sql: string, ...rest: unknown[][]) => {
            queries.push({ sql, params: (rest[0] ?? []) as unknown[] });
            return { rows: [{ id: 'ch-1' }] };
          }),
          release: vi.fn(),
        }),
      };

      // Need a valid state JWT signed with the same secret.
      const jwt = require('jsonwebtoken');
      const state = jwt.sign(
        { accountId: 'acct-1', workspaceId: 'ws-1', userId: 'user-1', channelName: 'Instagram — TestCo', platform: 'instagram' },
        mockConfig.jwt.secret,
        { expiresIn: '10m' },
      );

      const res = await request(app)
        .get('/api/channels/oauth/callback')
        .query({ code: 'auth-code', state });

      expect(res.status).toBe(302);
      expect(res.headers.location).toContain('meta=connected');
      // Scope capture: the granted list lands on platform_metadata.
      // Upsert (dedupe fix): write is INSERT (new asset) or UPDATE (reconnect);
      // name is param 0 in both, platform_metadata param 2 (insert) / 1 (update).
      const insert = queries.find((q) => q.sql.includes('INSERT INTO channels'));
      const write = insert ?? queries.find((q) => q.sql.includes('UPDATE channels'));
      expect(write).toBeDefined();
      const metadata = JSON.parse(String(write!.params[insert ? 2 : 1]));
      expect(metadata.grantedScopes).toEqual(['instagram_basic', 'instagram_manage_messages']);
      expect(typeof metadata.grantedAt).toBe('string');
      // Profile naming (Mixpost parity): name follows the granted IG profile.
      expect(String(write!.params[0])).toContain('convocx');
      expect(metadata.pageId).toBe('page-1');
      expect(metadata.pageName).toBe('ConvoCX');
      expect(metadata.instagramAccountId).toBe('ig-1');
      expect(metadata.instagramUsername).toBe('convocx');
    });

    it('names Messenger channels after the granted Page', async () => {
      vi.mocked(metaGraph.exchangeCodeForToken).mockResolvedValue({ access_token: 'short' } as any);
      vi.mocked(metaGraph.exchangeForLongLivedToken).mockResolvedValue({ access_token: 'long' } as any);
      vi.mocked(metaGraph.getUserPages).mockResolvedValue([
        { id: 'page-9', name: 'Google Business Group Abeokuta', accessToken: 'page-token' },
      ]);
      vi.mocked(metaGraph.getGrantedScopes).mockResolvedValue(['pages_messaging']);

      const queries: Array<{ sql: string; params: unknown[] }> = [];
      const app = createApp();
      app.locals.pg = {
        connect: () => Promise.resolve({
          query: vi.fn(async (sql: string, ...rest: unknown[][]) => {
            queries.push({ sql, params: (rest[0] ?? []) as unknown[] });
            return { rows: [{ id: 'ch-2' }] };
          }),
          release: vi.fn(),
        }),
      };

      const jwt = require('jsonwebtoken');
      const state = jwt.sign(
        { accountId: 'acct-1', workspaceId: 'ws-1', userId: 'user-1', channelName: 'Messenger — connecting…', platform: 'facebook' },
        mockConfig.jwt.secret,
        { expiresIn: '10m' },
      );

      const res = await request(app)
        .get('/api/channels/oauth/callback')
        .query({ code: 'auth-code', state });

      expect(res.status).toBe(302);
      const insert = queries.find((q) => q.sql.includes('INSERT INTO channels'));
      const write = insert ?? queries.find((q) => q.sql.includes('UPDATE channels'));
      expect(String(write!.params[0])).toBe('Messenger — Google Business Group Abeokuta');
      expect(JSON.parse(String(write!.params[insert ? 2 : 1])).pageId).toBe('page-9');
    });

    it('redirects to denied when Meta returns an error', async () => {
      const app = createApp();
      const res = await request(app)
        .get('/api/channels/oauth/callback')
        .query({ error: 'access_denied', error_description: 'user said no' });

      expect(res.status).toBe(302);
      expect(res.headers.location).toContain('meta=denied');
    });

    it('returns 400 for missing code', async () => {
      const app = createApp();
      const res = await request(app).get('/api/channels/oauth/callback');
      expect(res.status).toBe(400);
    });

    it('returns 400 for invalid state', async () => {
      const app = createApp();
      const res = await request(app)
        .get('/api/channels/oauth/callback')
        .query({ code: 'abc', state: 'tampered-state' });

      expect(res.status).toBe(400);
    });
  });
});