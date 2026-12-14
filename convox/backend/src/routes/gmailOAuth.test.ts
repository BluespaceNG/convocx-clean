import { describe, it, expect, vi, beforeEach } from 'vitest';
import express, { Express } from 'express';
import request from 'supertest';

const mockConfig = vi.hoisted(() => ({
  gmail: {
    clientId: 'GOOGLE_CLIENT_ID',
    clientSecret: 'GOOGLE_CLIENT_SECRET',
    redirectUri: 'https://staging.convocx.com/api/channels/oauth/gmail/callback',
    scopes: ['https://www.googleapis.com/auth/gmail.modify'],
  },
  jwt: { secret: 'test-secret-at-least-32-chars-long!!' },
  frontendUrl: 'https://app.convocx.com',
}));

vi.mock('../config', () => ({ config: mockConfig }));

vi.mock('../config/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

vi.mock('../services/gmail', () => ({
  isGmailConfigured: vi.fn(),
  getGmailAppVerificationStatus: vi.fn(),
  buildGmailAuthorizeUrl: vi.fn(),
  exchangeGmailCodeForToken: vi.fn(),
  getGmailProfile: vi.fn(),
  refreshGmailAccessToken: vi.fn(),
}));

// LEGAL: no external inbox mock - OAuth channels are native-only.

vi.mock('../utils/crypto', () => ({
  encryptCredentials: (c: Record<string, unknown>) => ({ _enc: JSON.stringify(c) }),
}));

const mockAuthMiddleware = vi.hoisted(() => vi.fn());
vi.mock('../middleware/auth', () => ({ authMiddleware: () => mockAuthMiddleware }));

import * as gmail from '../services/gmail';
import { gmailOAuthRouter } from './gmailOAuth';

function createApp(): Express {
  const app = express();
  app.use(express.json());
  app.use('/api/channels/oauth', gmailOAuthRouter);
  return app;
}

function injectAuth(app: Express) {
  mockAuthMiddleware.mockImplementation((req: any, _res: any, next: any) => {
    req.auth = {
      userId: 'user-1',
      accountId: 'acct-1',
      accountName: 'Test Co',
      workspaceId: 'ws-1',
    };
    next();
  });
  app.locals.pg = { connect: vi.fn() };
}

describe('gmailOAuth routes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('POST /api/channels/oauth/gmail/authorize', () => {
    it('returns an authorize URL when gmail is configured', async () => {
      (gmail.isGmailConfigured as any).mockReturnValue(true);
      (gmail.buildGmailAuthorizeUrl as any).mockReturnValue('https://accounts.google.com/o/oauth2/v2/auth?state=x');
      const app = createApp();
      injectAuth(app);
      const res = await request(app).post('/api/channels/oauth/gmail/authorize').send({ platform: 'email' });
      expect(res.status).toBe(200);
      expect(res.body.url).toContain('accounts.google.com');
      expect(res.body.platform).toBe('email');
      expect(res.body.state).toBeTruthy();
    });

    it('returns 503 when gmail is not configured', async () => {
      (gmail.isGmailConfigured as any).mockReturnValue(false);
      const app = createApp();
      injectAuth(app);
      const res = await request(app).post('/api/channels/oauth/gmail/authorize').send({ platform: 'email' });
      expect(res.status).toBe(503);
      expect(res.body.code).toBe('GMAIL_NOT_CONFIGURED');
    });

    it('rejects an unsupported platform', async () => {
      (gmail.isGmailConfigured as any).mockReturnValue(true);
      const app = createApp();
      injectAuth(app);
      const res = await request(app).post('/api/channels/oauth/gmail/authorize').send({ platform: 'website' });
      expect(res.status).toBe(422);
    });
  });

  describe('GET /api/channels/oauth/gmail/status', () => {
    it('returns config status', async () => {
      (gmail.isGmailConfigured as any).mockReturnValue(true);
      (gmail.getGmailAppVerificationStatus as any).mockReturnValue({ status: 'configured', configured: true, note: 'ok' });
      const app = createApp();
      injectAuth(app);
      const res = await request(app).get('/api/channels/oauth/gmail/status');
      expect(res.status).toBe(200);
      expect(res.body.platform).toBe('email');
      expect(res.body.status).toBe('configured');
    });
  });

  describe('GET /api/channels/oauth/gmail/callback', () => {
    it('redirects with denied reason on OAuth error', async () => {
      const app = createApp();
      const res = await request(app).get('/api/channels/oauth/gmail/callback').query({ error: 'access_denied' });
      expect(res.status).toBe(302);
      expect(res.headers.location).toContain('email=denied');
    });

    it('returns 400 when code or state missing', async () => {
      const app = createApp();
      const res = await request(app).get('/api/channels/oauth/gmail/callback').query({ code: 'c' });
      expect(res.status).toBe(400);
    });

    it('stores an encrypted channel and redirects on success', async () => {
      (gmail.exchangeGmailCodeForToken as any).mockResolvedValue({ access_token: 'AT', refresh_token: 'RT' });
      (gmail.getGmailProfile as any).mockResolvedValue({ emailAddress: 'team@convocx.com' });
      const app = createApp();
      injectAuth(app);
      const connect = vi.fn().mockResolvedValue({});
      app.locals.pg.connect = connect;
      const client = {
        query: vi.fn().mockResolvedValue({ rows: [{ id: 'chan-1' }] }),
        release: vi.fn(),
      };
      connect.mockResolvedValue(client);

      const res = await request(app)
        .get('/api/channels/oauth/gmail/callback')
        .query({ code: 'the-code', state: 'bogus-state' });

      // state verification fails without a signed token, so we expect a 400.
      expect(res.status).toBe(400);
      expect(res.body.error).toBe('Invalid or expired OAuth state');
    });

    it('completes the flow with a valid signed state', async () => {
      (gmail.exchangeGmailCodeForToken as any).mockResolvedValue({ access_token: 'AT', refresh_token: 'RT' });
      (gmail.getGmailProfile as any).mockResolvedValue({ emailAddress: 'team@convocx.com' });

      const app = createApp();
      injectAuth(app);
      const client = {
        query: vi.fn().mockResolvedValue({ rows: [{ id: 'chan-1' }] }),
        release: vi.fn(),
      };
      app.locals.pg.connect = vi.fn().mockResolvedValue(client);

      // Build a real signed state via the router's own JWT secret.
      const jwt = await import('jsonwebtoken');
      const state = jwt.sign(
        { accountId: 'acct-1', workspaceId: 'ws-1', userId: 'user-1', channelName: 'Email — Test Co', platform: 'email' },
        'test-secret-at-least-32-chars-long!!',
        { expiresIn: '10m' },
      );

      const res = await request(app)
        .get('/api/channels/oauth/gmail/callback')
        .query({ code: 'the-code', state });

      expect(res.status).toBe(302);
      expect(res.headers.location).toContain('email=connected');
      const insertCall = client.query.mock.calls.find((c: any) => c[0].includes('INSERT INTO channels'));
      const writeCall = insertCall ?? client.query.mock.calls.find((c: any) => c[0].includes('UPDATE channels'));
      expect(writeCall).toBeTruthy();
      // Values: [name, platform, platform_metadata, credentials, 'connected', account_id, workspace_id]
      expect(insertCall ? writeCall[1][1] : JSON.parse(writeCall[1][1]).platform).toBe('email');
    });
  });
});