import { describe, it, expect, vi, beforeEach } from 'vitest';
import express, { Express } from 'express';
import request from 'supertest';

const mockIngest = vi.fn();
const mockConfig = vi.fn();
const mockPublish = vi.fn().mockResolvedValue(1);

vi.mock('../services/widget', () => ({
  ingestWidgetMessage: mockIngest,
  getWidgetConfig: mockConfig,
  getWidgetArticles: vi.fn().mockResolvedValue([]),
  getWidgetConversationState: vi.fn().mockResolvedValue({ status: 'open', options: { allowAttachments: false, allowScreenShare: false }, messages: [] }),
  signVisitorToken: vi.fn().mockReturnValue('visitor-token-1'),
  verifyVisitorToken: vi.fn((token: string) => (token === 'visitor-token-1' ? { cid: 'conv-1', sk: 'sitekey-12345678', purpose: 'widget-visitor' } : null)),
}));

vi.mock('../config/logger', () => ({
  logger: {
    error: vi.fn(),
    warn: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
  },
}));

async function createApp(): Promise<Express> {
  const { widgetRouter } = await import('./widget');
  const app = express();
  app.locals.pg = { query: vi.fn() };
  app.locals.redis = { publish: mockPublish };
  app.use(express.json());
  app.use('/api/widget', widgetRouter);
  return app;
}

describe('GET /api/widget/config', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns branding config for a valid site key', async () => {
    mockConfig.mockResolvedValue({
      enabled: true,
      name: 'Acme Support',
      greeting: 'Hi there!',
      primaryColor: '#7c5cfc',
      chatBubble: '/chat-bubble.svg',
      siteKey: 'sitekey-12345678',
    });
    const app = await createApp();
    const res = await request(app).get('/api/widget/config?siteKey=sitekey-12345678');
    expect(res.status).toBe(200);
    expect(res.body.config.name).toBe('Acme Support');
    expect(mockConfig).toHaveBeenCalled();
  });

  it('returns 404 for unknown or disabled widget', async () => {
    mockConfig.mockResolvedValue(null);
    const app = await createApp();
    const res = await request(app).get('/api/widget/config?siteKey=sitekey-12345678');
    expect(res.status).toBe(404);
  });

  it('returns 422 when siteKey is missing', async () => {
    const app = await createApp();
    const res = await request(app).get('/api/widget/config');
    expect(res.status).toBe(422);
  });
});

describe('POST /api/widget/messages', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('ingests a widget message and publishes inbox events', async () => {
    mockIngest.mockResolvedValue({
      conversation_id: 'conv-1',
      message_id: 'msg-1',
      workspace_id: 'ws-1',
      account_id: 'acc-1',
    });
    const app = await createApp();
    const res = await request(app)
      .post('/api/widget/messages')
      .send({
        siteKey: 'sitekey-12345678',
        visitor: { name: 'Jane', email: 'jane@example.com' },
        body: 'Hello, need help',
      });
    expect(res.status).toBe(201);
    expect(res.body.conversation_id).toBe('conv-1');
    expect(res.body.visitorToken).toBe('visitor-token-1');
    expect(mockPublish).toHaveBeenCalledWith('conversation:conv-1:messages', expect.any(String));
    expect(mockPublish).toHaveBeenCalledWith('account:acc-1:updates', expect.any(String));
  });

  it('returns 422 for an empty body', async () => {
    const app = await createApp();
    const res = await request(app).post('/api/widget/messages').send({ siteKey: 'sitekey-12345678', body: '' });
    expect(res.status).toBe(422);
  });

  it('returns 404 when the site key is invalid', async () => {
    const err = new Error('Invalid widget site key');
    (err as { statusCode?: number }).statusCode = 404;
    mockIngest.mockRejectedValue(err);
    const app = await createApp();
    const res = await request(app)
      .post('/api/widget/messages')
      .send({ siteKey: 'sitekey-12345678', body: 'hello' });
    expect(res.status).toBe(404);
  });
});