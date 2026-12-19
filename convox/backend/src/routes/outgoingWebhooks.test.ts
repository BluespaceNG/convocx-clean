import { describe, it, expect, vi, beforeEach } from 'vitest';
import express, { Express } from 'express';
import request from 'supertest';

vi.mock('../config/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() } }));
vi.mock('../middleware/auth', () => ({
  authMiddleware: () => (req: any, _res: any, next: any) => {
    const role = (globalThis as Record<string, unknown>).__whRole || 'workspace_admin';
    req.auth = { userId: 'user-1', userEmail: 'admin@acme.test', accountId: 'acct-1', workspaceId: 'ws-1', role, permissions: [], plan: { tier: 'business', status: 'active', level: 2 } };
    next();
  },
}));
vi.mock('../services/workspaceModules', () => ({ moduleGate: () => (_req: any, _res: any, next: any) => next() }));
vi.mock('../services/planLimits', () => ({ getPlanLimits: vi.fn(async () => ({ features: ['webhooks'] })), hasPlanFeature: vi.fn(() => true) }));

import { outgoingWebhooksRouter } from './outgoingWebhooks';

function createApp(pgQuery: ReturnType<typeof vi.fn>): Express {
  const app = express();
  app.use(express.json());
  app.locals.pg = { query: pgQuery };
  app.use('/api/webhooks-out', outgoingWebhooksRouter);
  return app;
}

describe('outgoing webhooks routes', () => {
  beforeEach(() => { vi.clearAllMocks(); (globalThis as Record<string, unknown>).__whRole = 'workspace_admin'; });

  it('lists last delivery status for webhook status dots', async () => {
    const q = vi.fn().mockResolvedValue({ rows: [{
      id: 'w1', account_id: 'acct-1', workspace_id: 'ws-1', name: 'n8n', url: 'https://example.test/hook',
      method: 'POST', content_type: 'application/json', max_attempts: 3, active: true, secret: null,
      events: ['conversation.created'], created_at: '2026-12-19T00:00:00Z',
      last_delivery_status: 'failed', last_delivery_code: 500, last_delivery_at: '2026-12-19T01:00:00Z',
    }] });
    const res = await request(createApp(q)).get('/api/webhooks-out');
    expect(res.status).toBe(200);
    expect(res.body.webhooks[0].lastDelivery).toEqual({ status: 'failed', responseCode: 500, createdAt: '2026-12-19T01:00:00Z' });
  });

  it('sends a signed test delivery and records the attempt', async () => {
    const q = vi.fn(async (sql: string) => {
      if (sql.includes('FROM outgoing_webhooks WHERE id = $1 AND account_id = $2')) {
        return { rows: [{ id: 'w1', account_id: 'acct-1', workspace_id: 'ws-1', name: 'n8n', url: 'https://example.test/hook', method: 'POST', content_type: 'application/json', max_attempts: 3, active: true, secret: 's3cret', events: ['message.sent'], created_at: '2026-12-19T00:00:00Z' }] };
      }
      if (sql.includes('INSERT INTO webhook_deliveries')) {
        return { rows: [{ id: 'd1', event: 'message.sent', status: 'delivered', response_code: 200, response_body: 'ok', error: null, attempt: 1, created_at: '2026-12-19T00:00:00Z' }] };
      }
      return { rows: [] };
    });
    const fetchMock = vi.fn(async () => new Response('ok', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const res = await request(createApp(q)).post('/api/webhooks-out/w1/test').send({});
    expect(res.status).toBe(201);
    expect(res.body.delivery.status).toBe('delivered');
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://example.test/hook');
    expect((init.headers as Record<string, string>)['X-ConvoCX-Signature']).toMatch(/^sha256=[0-9a-f]{64}$/);
    expect(String(init.body)).toContain('"test":true');
    const insert = q.mock.calls.find((c) => String(c[0]).includes('INSERT INTO webhook_deliveries'));
    expect(insert?.[1]?.[3]).toBe('delivered');
    vi.unstubAllGlobals();
  });

  it('records failed test deliveries without throwing and enforces api.manage for agents', async () => {
    const q = vi.fn(async (sql: string) => {
      if (sql.includes('FROM outgoing_webhooks WHERE id = $1 AND account_id = $2')) {
        return { rows: [{ id: 'w1', account_id: 'acct-1', workspace_id: 'ws-1', name: 'n8n', url: 'https://example.test/hook', method: 'POST', content_type: 'application/json', max_attempts: 3, active: true, secret: null, events: ['message.sent'], created_at: '2026-12-19T00:00:00Z' }] };
      }
      if (sql.includes('INSERT INTO webhook_deliveries')) return { rows: [{ id: 'd2', event: 'message.sent', status: 'failed', response_code: null, error: 'connection refused', attempt: 1, created_at: '2026-12-19T00:00:00Z' }] };
      return { rows: [] };
    });
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('connection refused'); }));
    const res = await request(createApp(q)).post('/api/webhooks-out/w1/test').send({});
    expect(res.status).toBe(201);
    expect(res.body.delivery.status).toBe('failed');
    expect(res.body.delivery.error).toBe('connection refused');
    (globalThis as Record<string, unknown>).__whRole = 'agent';
    const denied = await request(createApp(q)).post('/api/webhooks-out/w1/test').send({});
    expect(denied.status).toBe(403);
    expect(denied.body.code).toBe('PERMISSION_REQUIRED');
    vi.unstubAllGlobals();
  });
});
