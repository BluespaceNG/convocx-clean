import { describe, it, expect, vi, beforeEach } from 'vitest';
import express, { Express } from 'express';
import request from 'supertest';

vi.mock('../config/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

vi.mock('../middleware/auth', () => ({
  authMiddleware: () => (req: any, _res: any, next: any) => {
    req.auth = { userId: 'user-1', userEmail: 'a@test.com', accountId: 'acct-1', workspaceId: 'ws-1', plan: { tier: 'business', status: 'active', level: 2 }, createdAt: '2025-01-01T00:00:00Z', nextPaymentDate: null, subscriptionCode: null };
    next();
  },
}));

const sendWhatsAppMessage = vi.fn(async () => ({ messageId: 'wamid.1' }));
vi.mock('../services/whatsapp', () => ({
  sendWhatsAppMessage: (...args: unknown[]) => sendWhatsAppMessage(...(args as [])),
}));
vi.mock('../services/gmail', () => ({ sendGmailMessage: vi.fn() }));
vi.mock('../services/emailIngest', () => ({ refreshTokenForChannel: vi.fn() }));
vi.mock('../services/imapIngest', () => ({ sendImapEmail: vi.fn() }));
vi.mock('./outgoingWebhooks', () => ({ dispatchWebhook: vi.fn(async () => []) }));

import { conversationsCreateRouter } from './conversationsCreate';

function createApp(channelRows: unknown[]): Express {
  const app = express();
  app.use(express.json());
  app.locals.pg = {
    query: vi.fn(async (sql: string) => {
      const s = String(sql);
      if (s.includes('FROM channels')) return { rows: channelRows };
      if (s.includes('enterprise_plans')) return { rows: [{}] };
      if (s.includes('FROM accounts')) return { rows: [{ limits_override: {}, ai_credits_grant: 0 }] };
      if (s.includes('INSERT INTO conversations')) return { rows: [{ id: 'convo-1' }] };
      if (s.includes('INSERT INTO messages')) return { rows: [{ id: 'msg-1' }] };
      return { rows: [] };
    }),
  };
  app.use('/api/conversations', conversationsCreateRouter);
  return app;
}

const waChannel = {
  id: '11111111-1111-4111-8111-111111111111', name: 'WhatsApp — Bluespace', platform: 'whatsapp',
  credentials: {}, account_id: 'acct-1', workspace_id: 'ws-1', created_by: null,
};

describe('POST /api/conversations (WhatsApp 24h rule)', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it('422s without a template (new WhatsApp conversations start outside the window)', async () => {
    const res = await request(createApp([waChannel]))
      .post('/api/conversations')
      .send({ channelId: '11111111-1111-4111-8111-111111111111', recipient: { phone: '+2349051609062' }, body: 'Hello there' });
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('WHATSAPP_TEMPLATE_REQUIRED');
    expect(sendWhatsAppMessage).not.toHaveBeenCalled();
  });

  it('422s on missing phone before template check', async () => {
    const res = await request(createApp([waChannel]))
      .post('/api/conversations')
      .send({ channelId: '11111111-1111-4111-8111-111111111111', recipient: {}, body: 'Hello', template: { name: 'hello_world' } });
    expect(res.status).toBe(422);
    expect(sendWhatsAppMessage).not.toHaveBeenCalled();
  });
});
