import { describe, it, expect, vi, beforeEach } from 'vitest';
import express, { Express } from 'express';
import request from 'supertest';

const mockConfig = vi.hoisted(() => ({
  meta: {
    appId: 'META_APP_ID',
    appSecret: 'META_APP_SECRET',
    apiVersion: 'v27.0',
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

vi.mock('../services/whatsapp', () => ({
  getWhatsAppEmbeddedConfig: vi.fn(),
  isWhatsAppConfigured: vi.fn(),
  validateWhatsAppWaba: vi.fn(),
  validateWhatsAppPhoneNumber: vi.fn(),
  listWhatsAppPhoneNumbers: vi.fn(),
  listWhatsAppTemplates: vi.fn(),
}));

// LEGAL: no external inbox mock - OAuth channels are native-only.

vi.mock('../utils/crypto', () => ({
  encryptCredentials: (c: Record<string, unknown>) => ({ _enc: JSON.stringify(c) }),
  decryptCredentials: (c: Record<string, unknown>) => {
    if (c._enc && typeof c._enc === 'string') return JSON.parse(c._enc);
    return c;
  },
}));

const mockAuthMiddleware = vi.hoisted(() => vi.fn());
vi.mock('../middleware/auth', () => ({ authMiddleware: () => mockAuthMiddleware }));

import * as whatsapp from '../services/whatsapp';
import { whatsappOAuthRouter } from './whatsappOAuth';

function createApp(): Express {
  const app = express();
  app.use(express.json());
  app.use('/api/channels/oauth', whatsappOAuthRouter);
  return app;
}

function injectAuth(app: Express, { db }: { db?: unknown } = {}) {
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
    if (db) req.db = db;
    next();
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('whatsappOAuthRouter', () => {
  describe('GET /whatsapp/embedded/config', () => {
    it('returns the SDK config when the Meta app is configured', async () => {
      vi.mocked(whatsapp.getWhatsAppEmbeddedConfig).mockReturnValue({
        configured: true,
        appId: 'META_APP_ID',
        version: '27.0',
        note: 'ready',
      });

      const app = createApp();
      injectAuth(app);
      const res = await request(app).get('/api/channels/oauth/whatsapp/embedded/config');
      expect(res.status).toBe(200);
      expect(res.body.platform).toBe('whatsapp');
      expect(res.body.appId).toBe('META_APP_ID');
    });
  });

  describe('POST /whatsapp/embedded/connect', () => {
    it('returns 503 when Meta is not configured', async () => {
      vi.mocked(whatsapp.isWhatsAppConfigured).mockReturnValue(false);
      const app = createApp();
      injectAuth(app);
      const res = await request(app).post('/api/channels/oauth/whatsapp/embedded/connect').send({});
      expect(res.status).toBe(503);
      expect(res.body.code).toBe('WHATSAPP_NOT_CONFIGURED');
    });

    it('rejects missing wabaId / token', async () => {
      vi.mocked(whatsapp.isWhatsAppConfigured).mockReturnValue(true);
      const app = createApp();
      injectAuth(app);
      const res = await request(app).post('/api/channels/oauth/whatsapp/embedded/connect').send({ wabaId: 'waba-1' });
      expect(res.status).toBe(422);
    });

    it('rejects an invalid WABA token (definitive rejection)', async () => {
      vi.mocked(whatsapp.isWhatsAppConfigured).mockReturnValue(true);
      vi.mocked(whatsapp.validateWhatsAppWaba).mockResolvedValue({
        valid: false, reachable: true, error: 'Invalid OAuth access token',
      });

      const app = createApp();
      injectAuth(app);
      const res = await request(app)
        .post('/api/channels/oauth/whatsapp/embedded/connect')
        .send({ wabaId: 'waba-1', systemUserAccessToken: 'bad-token' });
      expect(res.status).toBe(422);
      expect(res.body.code).toBe('WHATSAPP_WABA_INVALID');
    });

    it('provisions the channel from the Embedded Signup result', async () => {
      vi.mocked(whatsapp.isWhatsAppConfigured).mockReturnValue(true);
      vi.mocked(whatsapp.validateWhatsAppWaba).mockResolvedValue({ valid: true, reachable: true, name: 'Test Business', id: 'waba-1' });
      vi.mocked(whatsapp.validateWhatsAppPhoneNumber).mockResolvedValue({
        valid: true, reachable: true, phoneNumber: '+2348000000000', verifiedName: 'Test Business',
      });

      const db = {
        query: vi.fn().mockResolvedValue({ rows: [{ id: 'ch-1' }] }),
      };
      const app = createApp();
      injectAuth(app, { db });

      const res = await request(app)
        .post('/api/channels/oauth/whatsapp/embedded/connect')
        .send({
          wabaId: 'waba-1',
          systemUserAccessToken: 'system-user-token',
          phoneNumberId: 'phone-1',
          phoneNumber: '+2348000000000',
          businessName: 'Test Business',
        });

      expect(res.status).toBe(201);
      expect(res.body.connected).toBe(true);
      const writeSql = db.query.mock.calls.map((c: unknown[]) => String(c[0]))
        .find((s: string) => s.includes('INSERT INTO channels') || s.includes('UPDATE channels'));
      expect(writeSql).toBeTruthy();
    });

    it('resolves the phone number from the WABA when not provided', async () => {
      vi.mocked(whatsapp.isWhatsAppConfigured).mockReturnValue(true);
      vi.mocked(whatsapp.validateWhatsAppWaba).mockResolvedValue({ valid: true, reachable: true, name: 'Test Business', id: 'waba-1' });
      vi.mocked(whatsapp.listWhatsAppPhoneNumbers).mockResolvedValue([
        { id: 'phone-1', displayPhoneNumber: '+2348000000000', verifiedName: 'Test Business' },
      ]);

      const db = { query: vi.fn().mockResolvedValue({ rows: [{ id: 'ch-1' }] }) };
      const app = createApp();
      injectAuth(app, { db });

      const res = await request(app)
        .post('/api/channels/oauth/whatsapp/embedded/connect')
        .send({ wabaId: 'waba-1', systemUserAccessToken: 'system-user-token' });

      expect(res.status).toBe(201);
      expect(whatsapp.listWhatsAppPhoneNumbers).toHaveBeenCalledWith('waba-1', 'system-user-token');
    });

    it('returns 422 when the WABA has no phone numbers', async () => {
      vi.mocked(whatsapp.isWhatsAppConfigured).mockReturnValue(true);
      vi.mocked(whatsapp.validateWhatsAppWaba).mockResolvedValue({ valid: true, reachable: true, name: 'Test Business', id: 'waba-1' });
      vi.mocked(whatsapp.listWhatsAppPhoneNumbers).mockResolvedValue([]);

      const app = createApp();
      injectAuth(app, { db: { query: vi.fn() } });

      const res = await request(app)
        .post('/api/channels/oauth/whatsapp/embedded/connect')
        .send({ wabaId: 'waba-1', systemUserAccessToken: 'system-user-token' });
      expect(res.status).toBe(422);
      expect(res.body.error).toContain('No WhatsApp phone number');
    });
  });

  describe('GET /whatsapp/:channelId/templates', () => {
    it('lists templates for a connected channel', async () => {
      vi.mocked(whatsapp.listWhatsAppTemplates).mockResolvedValue([
        { id: 't1', name: 'hello', status: 'APPROVED', category: 'UTILITY', language: 'en_US', components: [] },
      ]);

      const db = {
        query: vi.fn().mockResolvedValue({
          rows: [{ credentials: { _enc: JSON.stringify({ wabaId: 'waba-1', accessToken: 'token' }) }, platform_metadata: {} }],
        }),
      };
      const app = createApp();
      injectAuth(app, { db });

      const res = await request(app).get('/api/channels/oauth/whatsapp/ch-1/templates');
      expect(res.status).toBe(200);
      expect(res.body.templates[0].name).toBe('hello');
      expect(whatsapp.listWhatsAppTemplates).toHaveBeenCalledWith('waba-1', 'token', { status: undefined });
    });

    it('returns 404 for an unknown channel', async () => {
      const app = createApp();
      injectAuth(app, { db: { query: vi.fn().mockResolvedValue({ rows: [] }) } });
      const res = await request(app).get('/api/channels/oauth/whatsapp/ch-404/templates');
      expect(res.status).toBe(404);
    });
  });
});