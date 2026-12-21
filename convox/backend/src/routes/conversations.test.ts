import { describe, it, expect, vi, beforeEach } from 'vitest';
import express, { Express } from 'express';
import request from 'supertest';

const mockListLocalConversations = vi.fn();
const mockLocalGetConversation = vi.fn();
const mockLocalUpdateConversation = vi.fn();
const mockLocalGetMessages = vi.fn();
const mockLocalSendMessage = vi.fn();
const mockLocalMarkConversationRead = vi.fn();
const mockCountUnreadInbound = vi.fn();
const mockSendTelegramMessage = vi.fn();
const mockSendTelegramReaction = vi.fn();

vi.mock('../services/conversations', () => ({
  listConversations: mockListLocalConversations,
  getConversation: mockLocalGetConversation,
  updateConversation: mockLocalUpdateConversation,
  getMessages: mockLocalGetMessages,
  sendMessage: mockLocalSendMessage,
  markConversationRead: mockLocalMarkConversationRead,
  countUnreadInbound: mockCountUnreadInbound,
}));

// LEGAL: no external inbox mock - conversations are native-only.

vi.mock('../middleware/auth', () => ({
  authMiddleware: () => (req: any, _res: any, next: any) => {
    req.auth = { userId: 'test-user-id', accountId: 'test-account-id', workspaceId: null };
    next();
  },
}));

vi.mock('../services/metaGraph', () => ({
  sendMessengerMessage: vi.fn(),
  sendInstagramMessage: vi.fn(),
}));

vi.mock('../utils/crypto', () => ({
  decryptCredentials: vi.fn(),
  encryptCredentials: vi.fn(),
}));

vi.mock('../services/telegramApi', () => ({
  sendTelegramMessage: (...args: unknown[]) => mockSendTelegramMessage(...args),
  sendTelegramReaction: (...args: unknown[]) => mockSendTelegramReaction(...args),
  telegramMessageIdFrom: (m: { external_id?: string | null; metadata?: { telegram?: { messageId?: number } } | null }) => {
    const match = /^tg:([^:]+):(\d+)$/.exec(String(m.external_id ?? ''));
    if (match) return Number(match[2]);
    const n = Number(m.metadata?.telegram?.messageId ?? 0);
    return Number.isFinite(n) && n > 0 ? n : null;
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

async function createApp(): Promise<Express> {
  const app = express();
  app.locals.pg = { query: vi.fn() };
  app.locals.redis = { publish: vi.fn().mockResolvedValue(1) };
  const { conversationsRouter } = await import('./conversations');
  app.use(express.json());
  app.use('/api/conversations', conversationsRouter);
  return app;
}

const mockNativeConvo = () => ({
  id: 'convo-1',
  account_id: 'test-account-id',
  channel_id: 'ch-1',
  status: 'open',
  participant_data: { name: 'Test User', email: 'test@test.com' },
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
});

describe('GET /api/conversations', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns 200 with data array (native listing)', async () => {
    mockListLocalConversations.mockResolvedValue({
      data: [mockNativeConvo()],
      total: 1,
      limit: 50,
      offset: 0,
    });

    const app = await createApp();
    const res = await request(app)
      .get('/api/conversations');

    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('data');
    expect(res.body).toHaveProperty('total');
    expect(Array.isArray(res.body.data)).toBe(true);
  });

  it('passes limit/offset to native listing', async () => {
    mockListLocalConversations.mockResolvedValue({
      data: [],
      total: 0,
      limit: 10,
      offset: 5,
    });

    const app = await createApp();
    await request(app)
      .get('/api/conversations?limit=10&offset=5');

    expect(mockListLocalConversations).toHaveBeenCalledWith(
      expect.any(Object),
      'test-account-id',
      null,
      expect.objectContaining({ limit: 10, offset: 5 }),
      'test-user-id',
    );
  });

  it('uses local DB path when search is provided', async () => {
    mockListLocalConversations.mockResolvedValue({
      data: [],
      total: 0,
      limit: 50,
      offset: 0,
    });

    const app = await createApp();
    await request(app)
      .get('/api/conversations?search=hello');

    expect(mockListLocalConversations).toHaveBeenCalledWith(
      expect.any(Object),
      'test-account-id',
      null,
      expect.objectContaining({ search: 'hello' }),
      'test-user-id',
    );
  });

  it('uses local DB path when channel_id is provided', async () => {
    mockListLocalConversations.mockResolvedValue({
      data: [],
      total: 0,
      limit: 50,
      offset: 0,
    });

    const app = await createApp();
    await request(app)
      .get('/api/conversations?channel_id=chan-123');

    expect(mockListLocalConversations).toHaveBeenCalledWith(
      expect.any(Object),
      'test-account-id',
      null,
      expect.objectContaining({ channel_id: ['chan-123'] }),
      'test-user-id',
    );
  });

  it('uses local DB path when assigned_to is provided', async () => {
    mockListLocalConversations.mockResolvedValue({
      data: [],
      total: 0,
      limit: 50,
      offset: 0,
    });

    const app = await createApp();
    await request(app)
      .get('/api/conversations?assigned_to=user-1');

    expect(mockListLocalConversations).toHaveBeenCalledWith(
      expect.any(Object),
      'test-account-id',
      null,
      expect.objectContaining({ assigned_to: 'user-1' }),
      'test-user-id',
    );
  });

  it('uses local DB path when date_from is provided', async () => {
    mockListLocalConversations.mockResolvedValue({
      data: [],
      total: 0,
      limit: 50,
      offset: 0,
    });

    const app = await createApp();
    await request(app)
      .get('/api/conversations?date_from=2025-01-01');

    expect(mockListLocalConversations).toHaveBeenCalledWith(
      expect.any(Object),
      'test-account-id',
      null,
      expect.objectContaining({ date_from: '2025-01-01' }),
      'test-user-id',
    );
  });

  it('uses local DB path when date_to is provided', async () => {
    mockListLocalConversations.mockResolvedValue({
      data: [],
      total: 0,
      limit: 50,
      offset: 0,
    });

    const app = await createApp();
    await request(app)
      .get('/api/conversations?date_to=2025-12-31');

    expect(mockListLocalConversations).toHaveBeenCalledWith(
      expect.any(Object),
      'test-account-id',
      null,
      expect.objectContaining({ date_to: '2025-12-31' }),
      'test-user-id',
    );
  });

  it('uses local DB path when status filter is provided', async () => {
    mockListLocalConversations.mockResolvedValue({
      data: [],
      total: 0,
      limit: 50,
      offset: 0,
    });

    const app = await createApp();
    await request(app)
      .get('/api/conversations?status=closed');

    expect(mockListLocalConversations).toHaveBeenCalledWith(
      expect.any(Object),
      'test-account-id',
      null,
      expect.objectContaining({ status: ['closed'] }),
      'test-user-id',
    );
  });

  it('uses local DB path when starred filter is provided', async () => {
    mockListLocalConversations.mockResolvedValue({
      data: [],
      total: 0,
      limit: 50,
      offset: 0,
    });

    const app = await createApp();
    await request(app)
      .get('/api/conversations?starred=true');

    expect(mockListLocalConversations).toHaveBeenCalledWith(
      expect.any(Object),
      'test-account-id',
      null,
      expect.objectContaining({ starred: true }),
      'test-user-id',
    );
  });

  it('uses local DB path when archived filter is provided', async () => {
    mockListLocalConversations.mockResolvedValue({
      data: [],
      total: 0,
      limit: 50,
      offset: 0,
    });

    const app = await createApp();
    await request(app)
      .get('/api/conversations?archived=true');

    expect(mockListLocalConversations).toHaveBeenCalledWith(
      expect.any(Object),
      'test-account-id',
      null,
      expect.objectContaining({ archived: true }),
      'test-user-id',
    );
  });

  it('passes combined filters to local DB path', async () => {
    mockListLocalConversations.mockResolvedValue({
      data: [],
      total: 0,
      limit: 50,
      offset: 0,
    });

    const app = await createApp();
    await request(app)
      .get('/api/conversations?status=open&starred=true&channel_id=ch-1');

    expect(mockListLocalConversations).toHaveBeenCalledWith(
      expect.any(Object),
      'test-account-id',
      null,
      expect.objectContaining({ status: ['open'], starred: true, channel_id: ['ch-1'] }),
      'test-user-id',
    );
  });

  it('splits comma-separated channel_id and status into arrays', async () => {
    mockListLocalConversations.mockResolvedValue({
      data: [],
      total: 0,
      limit: 50,
      offset: 0,
    });

    const app = await createApp();
    await request(app)
      .get('/api/conversations?channel_id=whatsapp,email&status=open,pending');

    expect(mockListLocalConversations).toHaveBeenCalledWith(
      expect.any(Object),
      'test-account-id',
      null,
      expect.objectContaining({ channel_id: ['whatsapp', 'email'], status: ['open', 'pending'] }),
      'test-user-id',
    );
  });

  it('always uses native listing (no external provider)', async () => {
    mockListLocalConversations.mockResolvedValue({
      data: [],
      total: 0,
      limit: 50,
      offset: 0,
    });

    const app = await createApp();
    await request(app)
      .get('/api/conversations?inbox_id=3');

    expect(mockListLocalConversations).toHaveBeenCalled();
  });

  it('handles native listing errors gracefully (stable contract, never raw driver text)', async () => {
    mockListLocalConversations.mockRejectedValue(new Error('Service unavailable'));

    const app = await createApp();
    const res = await request(app)
      .get('/api/conversations');

    // B-3.1 never-500 contract: only genuine crashes 500, and then with a
    // stable code + message (the raw driver text stays in server logs).
    expect(res.status).toBe(500);
    expect(res.body.error).toBe('Could not load conversations — please retry.');
    expect(res.body.code).toBe('CONVERSATIONS_UNAVAILABLE');
    expect(res.body.error).not.toContain('Service unavailable');
  });
});

describe('PATCH /:id', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('updates is_archived flag', async () => {
    mockLocalUpdateConversation.mockResolvedValue({
      id: 'convo-1',
      is_archived: true,
      is_starred: false,
      status: 'open',
      priority: 'normal',
      assigned_to: null,
    });

    const app = await createApp();
    const res = await request(app)
      .patch('/api/conversations/convo-1')
      .send({ is_archived: true });

    expect(res.status).toBe(200);
    expect(res.body.is_archived).toBe(true);
    expect(mockLocalUpdateConversation).toHaveBeenCalledWith(
      expect.any(Object),
      'convo-1',
      'test-account-id',
      null,
      expect.objectContaining({ is_archived: true }),
    );
  });

  it('updates is_starred flag', async () => {
    mockLocalUpdateConversation.mockResolvedValue({
      id: 'convo-1',
      is_archived: false,
      is_starred: true,
      status: 'open',
      priority: 'normal',
      assigned_to: null,
    });

    const app = await createApp();
    const res = await request(app)
      .patch('/api/conversations/convo-1')
      .send({ is_starred: true });

    expect(res.status).toBe(200);
    expect(res.body.is_starred).toBe(true);
    expect(mockLocalUpdateConversation).toHaveBeenCalledWith(
      expect.any(Object),
      'convo-1',
      'test-account-id',
      null,
      expect.objectContaining({ is_starred: true }),
    );
  });

  it('returns 404 when conversation not found', async () => {
    mockLocalUpdateConversation.mockResolvedValue(null);

    const app = await createApp();
    const res = await request(app)
      .patch('/api/conversations/convo-1')
      .send({ is_archived: true });

    expect(res.status).toBe(404);
  });
});

describe('POST /:id/archive', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('toggles archive on', async () => {
    mockLocalGetConversation.mockResolvedValue({
      id: 'convo-1',
      is_archived: false,
      is_starred: false,
    });
    mockLocalUpdateConversation.mockResolvedValue({
      id: 'convo-1',
      is_archived: true,
      is_starred: false,
    });

    const app = await createApp();
    const res = await request(app)
      .post('/api/conversations/convo-1/archive');

    expect(res.status).toBe(200);
    expect(res.body.is_archived).toBe(true);
  });

  it('toggles archive off', async () => {
    mockLocalGetConversation.mockResolvedValue({
      id: 'convo-1',
      is_archived: true,
      is_starred: false,
    });
    mockLocalUpdateConversation.mockResolvedValue({
      id: 'convo-1',
      is_archived: false,
      is_starred: false,
    });

    const app = await createApp();
    const res = await request(app)
      .post('/api/conversations/convo-1/archive');

    expect(res.status).toBe(200);
    expect(res.body.is_archived).toBe(false);
  });

  it('returns 404 when conversation not found', async () => {
    mockLocalGetConversation.mockResolvedValue(null);

    const app = await createApp();
    const res = await request(app)
      .post('/api/conversations/convo-1/archive');

    expect(res.status).toBe(404);
  });
});

describe('POST /:id/messages - validation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns 422 when body and content are both missing', async () => {
    const app = await createApp();
    const res = await request(app)
      .post('/api/conversations/1/messages')
      .send({});

    expect(res.status).toBe(422);
    expect(res.body.error).toBe('Validation failed');
    expect(res.body.details.some((d: any) =>
      d.field === 'body' && d.message.toLowerCase().includes('required'),
    )).toBe(true);
  });

  it('returns 422 when body is empty string', async () => {
    const app = await createApp();
    const res = await request(app)
      .post('/api/conversations/1/messages')
      .send({ body: '' });

    expect(res.status).toBe(422);
  });

  it('passes validation with valid body', async () => {
    mockLocalGetConversation.mockResolvedValue({
      id: '11111111-1111-4111-8111-111111111111',
      channel_id: 'ch-website',
      participant_data: {},
    });

    const app = await createApp();
    app.locals.pg = {
      query: vi.fn().mockResolvedValue({
        rows: [{ id: 'ch-website', platform: 'website', credentials: {} }],
      }),
    };
    mockLocalSendMessage.mockResolvedValue({
      id: 'msg-1',
      body: 'Hello world',
      created_at: new Date().toISOString(),
    });

    const res = await request(app)
      .post('/api/conversations/11111111-1111-4111-8111-111111111111/messages')
      .send({ body: 'Hello world' });

    expect(res.status).not.toBe(422);
  });
});

describe('GET /:id/messages - invalid id validation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns 400 for a non-numeric, non-UUID id without touching the DB', async () => {
    const app = await createApp();
    const res = await request(app)
      .get('/api/conversations/abc/messages');

    expect(res.status).toBe(400);
    expect(res.body.error).toContain('Invalid');
  });

  it('returns 400 for a non-numeric, non-UUID id like "not-a-number"', async () => {
    const app = await createApp();
    const res = await request(app)
      .get('/api/conversations/not-a-number/messages');

    expect(res.status).toBe(400);
    expect(res.body.error).toContain('Invalid');
  });
});

describe('PATCH /:id - validation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns 422 for invalid status value', async () => {
    const app = await createApp();
    const res = await request(app)
      .patch('/api/conversations/convo-1')
      .send({ status: 'invalid_status' });

    expect(res.status).toBe(422);
    expect(res.body.error).toBe('Validation failed');
    expect(res.body.details.some((d: any) => d.field === 'status')).toBe(true);
  });

  it('returns 422 for invalid priority value', async () => {
    const app = await createApp();
    const res = await request(app)
      .patch('/api/conversations/convo-1')
      .send({ priority: 'critical' });

    expect(res.status).toBe(422);
    expect(res.body.error).toBe('Validation failed');
    expect(res.body.details.some((d: any) => d.field === 'priority')).toBe(true);
  });

  it('passes validation with valid update payload', async () => {
    mockLocalUpdateConversation.mockResolvedValue({
      id: 'convo-1',
      is_archived: false,
      is_starred: false,
      status: 'resolved',
      priority: 'high',
      assigned_to: null,
    });

    const app = await createApp();
    const res = await request(app)
      .patch('/api/conversations/convo-1')
      .send({ status: 'resolved', priority: 'high' });

    expect(res.status).not.toBe(422);
  });
});

describe('POST /:id/star', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('toggles star on', async () => {
    mockLocalGetConversation.mockResolvedValue({
      id: 'convo-1',
      is_archived: false,
      is_starred: false,
    });
    mockLocalUpdateConversation.mockResolvedValue({
      id: 'convo-1',
      is_archived: false,
      is_starred: true,
    });

    const app = await createApp();
    const res = await request(app)
      .post('/api/conversations/convo-1/star');

    expect(res.status).toBe(200);
    expect(res.body.is_starred).toBe(true);
  });

  it('toggles star off', async () => {
    mockLocalGetConversation.mockResolvedValue({
      id: 'convo-1',
      is_archived: false,
      is_starred: true,
    });
    mockLocalUpdateConversation.mockResolvedValue({
      id: 'convo-1',
      is_archived: false,
      is_starred: false,
    });

    const app = await createApp();
    const res = await request(app)
      .post('/api/conversations/convo-1/star');

    expect(res.status).toBe(200);
    expect(res.body.is_starred).toBe(false);
  });

  it('returns 404 when conversation not found', async () => {
    mockLocalGetConversation.mockResolvedValue(null);

    const app = await createApp();
    const res = await request(app)
      .post('/api/conversations/convo-1/star');

    expect(res.status).toBe(404);
  });
});

describe('POST /:id/messages — borrowed channels (B-2 bridge)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const borrowedRow = {
    id: 'ch-borrowed',
    platform: 'facebook',
    credentials: {},
    platform_metadata: { borrowed: true, mixpostAccountUuid: 'a-1', mixpostProvider: 'facebook_page' },
  };

  it('accepts outbound on a borrowed channel (202 queued, never 500)', async () => {
    mockLocalGetConversation.mockResolvedValue({
      id: 'convo-b1',
      account_id: 'test-account-id',
      channel_id: 'ch-borrowed',
      channel_name: 'Bluespace',
      participant_data: {},
    });
    mockLocalSendMessage.mockResolvedValue({
      id: 'msg-1',
      body: 'Hello borrowed world',
      created_at: new Date().toISOString(),
    });
    const pgQuery = vi.fn().mockResolvedValue({ rows: [borrowedRow] });
    const redisPublish = vi.fn().mockResolvedValue(1);

    const app = await createApp();
    app.locals.pg = { query: pgQuery };
    app.locals.redis = { publish: redisPublish };

    const res = await request(app)
      .post('/api/conversations/convo-b1/messages')
      .send({ body: 'Hello borrowed world' });

    expect(res.status).toBe(202);
    expect(res.body.bridgeStatus).toBe('queued');
    expect(pgQuery).toHaveBeenCalledWith(
      expect.stringContaining('SELECT id, platform, credentials, platform_metadata FROM channels'),
      expect.anything(),
    );
  });

  it('422s when the borrow link is broken (re-link instead of 500)', async () => {
    mockLocalGetConversation.mockResolvedValue({
      id: 'convo-b2',
      account_id: 'test-account-id',
      channel_id: 'ch-broken',
      participant_data: {},
    });
    const pgQuery = vi.fn().mockResolvedValue({
      rows: [{ ...borrowedRow, id: 'ch-broken', platform_metadata: { borrowed: true } }],
    });
    const app = await createApp();
    app.locals.pg = { query: pgQuery };
    app.locals.redis = { publish: vi.fn().mockResolvedValue(1) };

    const res = await request(app)
      .post('/api/conversations/convo-b2/messages')
      .send({ body: 'hi' });

    expect(res.status).toBe(422);
    expect(res.body.code).toBe('BORROW_LINK_MISSING');
  });
});

describe('POST /:id/messages — native Meta channels (Send API)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const metaRow = {
    id: 'ch-meta',
    platform: 'facebook',
    credentials: { _enc: 'cipher-blob' },
    platform_metadata: { pageId: '157396355175587' },
  };

  it('sends via Messenger Send API and persists with the message id', async () => {
    mockLocalGetConversation.mockResolvedValue({
      id: 'convo-m1',
      account_id: 'test-account-id',
      channel_id: 'ch-meta',
      channel_name: 'Messenger — GBA',
      external_id: 'meta:157396355175587:4635049006570078',
      participant_data: {},
    });
    mockLocalSendMessage.mockResolvedValue({ id: 'msg-1', body: 'Thank God', created_at: new Date().toISOString() });
    const { sendMessengerMessage: sendMessenger, sendInstagramMessage: sendInstagram } = await import('../services/metaGraph') as { sendMessengerMessage: ReturnType<typeof vi.fn>; sendInstagramMessage: ReturnType<typeof vi.fn> };
    sendMessenger.mockResolvedValue({ messageId: 'mid.123' });
    const { decryptCredentials: decrypt } = await import('../utils/crypto') as { decryptCredentials: ReturnType<typeof vi.fn> };
    decrypt.mockReturnValue({ pageAccessToken: 'page-token', pageId: '157396355175587' });

    const pgQuery = vi.fn().mockResolvedValue({ rows: [metaRow] });
    const app = await createApp();
    app.locals.pg = { query: pgQuery };
    app.locals.redis = { publish: vi.fn().mockResolvedValue(1) };

    const res = await request(app)
      .post('/api/conversations/convo-m1/messages')
      .send({ body: 'Thank God' });

    expect(res.status).toBe(201);
    expect(sendMessenger).toHaveBeenCalledWith('page-token', '4635049006570078', 'Thank God');
    const updates = pgQuery.mock.calls.filter((c) => String(c[0]).includes('UPDATE messages SET external_id'));
    expect(updates.length).toBe(1);
  });

  it('502s with META_SEND_FAILED when Graph rejects the send', async () => {
    mockLocalGetConversation.mockResolvedValue({
      id: 'convo-m2',
      account_id: 'test-account-id',
      channel_id: 'ch-meta',
      external_id: 'meta:157396355175587:4635049006570078',
      participant_data: {},
    });
    const { sendMessengerMessage: sendMessenger, sendInstagramMessage: sendInstagram } = await import('../services/metaGraph') as { sendMessengerMessage: ReturnType<typeof vi.fn>; sendInstagramMessage: ReturnType<typeof vi.fn> };
    sendMessenger.mockResolvedValue({ error: '(#10) Not authorized' });

    const app = await createApp();
    app.locals.pg = { query: vi.fn().mockResolvedValue({ rows: [metaRow] }) };
    app.locals.redis = { publish: vi.fn().mockResolvedValue(1) };

    const res = await request(app)
      .post('/api/conversations/convo-m2/messages')
      .send({ body: 'hi' });

    expect(res.status).toBe(502);
    expect(res.body.code).toBe('META_SEND_FAILED');
    // Rejected sends are never persisted.
    expect(mockLocalSendMessage).not.toHaveBeenCalled();
  });

  it('sends Instagram replies through the IG account id', async () => {
    mockLocalGetConversation.mockResolvedValue({
      id: 'convo-m3',
      account_id: 'test-account-id',
      channel_id: 'ch-meta',
      external_id: 'meta:17841411701239246:25109162622060465',
      participant_data: {},
    });
    mockLocalSendMessage.mockResolvedValue({ id: 'msg-3', body: 'Really', created_at: new Date().toISOString() });
    const sendInstagram = (await import('../services/metaGraph') as { sendInstagramMessage: ReturnType<typeof vi.fn> }).sendInstagramMessage;
    sendInstagram.mockResolvedValue({ messageId: 'mid.ig' });
    const { decryptCredentials: decrypt } = await import('../utils/crypto') as { decryptCredentials: ReturnType<typeof vi.fn> };
    decrypt.mockReturnValue({ pageAccessToken: 'page-token' });

    const app = await createApp();
    app.locals.pg = { query: vi.fn().mockResolvedValue({ rows: [{ ...metaRow, platform: 'instagram', platform_metadata: { pageId: '157396355175587', instagramAccountId: '17841411701239246' } }] }) };
    app.locals.redis = { publish: vi.fn().mockResolvedValue(1) };

    const res = await request(app)
      .post('/api/conversations/convo-m3/messages')
      .send({ body: 'Really' });

    expect(res.status).toBe(201);
    expect(sendInstagram).toHaveBeenCalledWith('17841411701239246', 'page-token', '25109162622060465', 'Really', { standalone: false });
  });

  it('sends standalone Instagram Login replies with the standalone flag', async () => {
    mockLocalGetConversation.mockResolvedValue({
      id: 'convo-ig-standalone',
      account_id: 'test-account-id',
      channel_id: 'ch-meta',
      external_id: 'meta:17841411701239246:25109162622060465',
      participant_data: {},
    });
    mockLocalSendMessage.mockResolvedValue({ id: 'msg-ig2', body: 'Hello IG', created_at: new Date().toISOString() });
    const sendInstagram = (await import('../services/metaGraph') as { sendInstagramMessage: ReturnType<typeof vi.fn> }).sendInstagramMessage;
    sendInstagram.mockResolvedValue({ messageId: 'mid.ig2' });
    const { decryptCredentials: decrypt } = await import('../utils/crypto') as { decryptCredentials: ReturnType<typeof vi.fn> };
    decrypt.mockReturnValue({ pageAccessToken: 'ig-long-token', instagramLogin: 'true', connectionMethod: 'instagram_login' });
    const app = await createApp();
    app.locals.pg = { query: vi.fn().mockResolvedValue({ rows: [{ ...metaRow, platform: 'instagram', platform_metadata: { pageId: '17841411701239246', instagramAccountId: '17841411701239246', connectionMethod: 'instagram_login' } }] }) };
    app.locals.redis = { publish: vi.fn().mockResolvedValue(1) };
    const res = await request(app)
      .post('/api/conversations/convo-ig-standalone/messages')
      .send({ body: 'Hello IG' });
    expect(res.status).toBe(201);
    expect(sendInstagram).toHaveBeenCalledWith('17841411701239246', 'ig-long-token', '25109162622060465', 'Hello IG', { standalone: true });
  });
});


describe('POST /bulk-status selected conversations', () => {
  beforeEach(() => vi.clearAllMocks());

  it('applies archive to explicitly selected conversation ids only', async () => {
    const app = await createApp();
    const query = vi.fn(async (sql: string) => {
      if (String(sql).includes('SELECT id FROM conversations')) return { rows: [{ id: '11111111-1111-4111-8111-111111111111' }] };
      return { rows: [], rowCount: 1 };
    });
    app.locals.pg = { query };
    const res = await request(app)
      .post('/api/conversations/bulk-status')
      .send({ action: 'archive', conversationIds: ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'] });
    expect(res.status).toBe(200);
    expect(res.body.updated).toBe(1);
    expect(mockListLocalConversations).not.toHaveBeenCalled();
    const update = query.mock.calls.find(([s]) => String(s).includes('is_archived = true'));
    expect(update).toBeTruthy();
    expect(update?.[1]).toEqual([['11111111-1111-4111-8111-111111111111']]);
  });

  it('rejects unknown bulk actions', async () => {
    const app = await createApp();
    const res = await request(app).post('/api/conversations/bulk-status').send({ action: 'destroy', conversationIds: [] });
    expect(res.status).toBe(422);
  });
});


describe('GET /api/conversations/export', () => {
  it('returns a CSV export scoped to the workspace with filters', async () => {
    const app = express();
    app.locals.pg = {
      query: vi.fn(async () => ({
        rows: [{
          id: 'conv-1', subject: 'Hello, world', status: 'open', priority: 'normal',
          channel_name: 'Email', channel_platform: 'email', customer_name: 'Jane',
          customer_email: 'jane@example.com', customer_phone: '', assigned_to: 'Agent',
          last_message_at: '2026-12-01T00:00:00Z', created_at: '2026-12-01T00:00:00Z',
          updated_at: '2026-12-01T00:00:00Z',
        }],
      })),
    };
    const { conversationsRouter } = await import('./conversations');
    app.use('/api/conversations', conversationsRouter);
    const res = await request(app).get('/api/conversations/export?search=hello&status=open&channel_id=email');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.headers['content-disposition']).toContain('conversations.csv');
    expect(res.text).toContain('"Hello, world"');
    expect(res.text).toContain('jane@example.com');
  });
});

describe('GET /api/conversations/unread-count', () => {
  beforeEach(() => vi.clearAllMocks());
  it('returns the total unread inbound message count', async () => {
    mockCountUnreadInbound.mockResolvedValue(5);
    const app = await createApp();
    const res = await request(app).get('/api/conversations/unread-count');
    expect(res.status).toBe(200);
    expect(res.body.unread).toBe(5);
    expect(mockCountUnreadInbound).toHaveBeenCalledWith(expect.anything(), 'test-account-id', null);
  });
});


describe('POST /:id/messages — quotes and Telegram reactions', () => {
  beforeEach(() => vi.clearAllMocks());

  const tgChannel = {
    id: 'ch-tg', platform: 'telegram', credentials: { _enc: 'cipher' },
    platform_metadata: { botUsername: 'convocx_bot' },
  };

  it('quotes an earlier message and sends Telegram reply_parameters', async () => {
    mockLocalGetConversation.mockResolvedValue({
      id: 'convo-tg', account_id: 'test-account-id', channel_id: 'ch-tg',
      channel_name: 'Telegram', external_id: 'telegram:439310446',
      participant_data: { name: 'Oluwatobi', external_id: '439310446' },
    });
    mockLocalSendMessage.mockResolvedValue({ id: 'msg-q1', body: 'Quoted reply', metadata: {}, created_at: new Date().toISOString() });
    mockSendTelegramMessage.mockResolvedValue({ messageId: 77 });
    const { decryptCredentials: decrypt } = await import('../utils/crypto') as { decryptCredentials: ReturnType<typeof vi.fn> };
    decrypt.mockReturnValue({ botToken: '123:tok' });
    const pgQuery = vi.fn(async (sql: string) => {
      if (sql.includes('SELECT id, external_id, body, direction, sender_data, metadata')) {
        return { rows: [{ id: 'm-orig', external_id: 'tg:439310446:5', body: 'Original question', direction: 'inbound', sender_data: { name: 'Oluwatobi' }, metadata: { telegram: { messageId: 5 } } }] };
      }
      if (sql.includes('SELECT id, platform, credentials, platform_metadata FROM channels')) return { rows: [tgChannel] };
      return { rows: [] };
    });
    const app = await createApp();
    app.locals.pg = { query: pgQuery };
    app.locals.redis = { publish: vi.fn().mockResolvedValue(1) };

    const res = await request(app)
      .post('/api/conversations/convo-tg/messages')
      .send({ body: 'Quoted reply', replyToMessageId: 'm-orig' });

    expect(res.status).toBe(201);
    expect(mockSendTelegramMessage).toHaveBeenCalledWith('123:tok', '439310446', 'Quoted reply', { replyToMessageId: 5 });
    const sentPayload = mockLocalSendMessage.mock.calls[0][4] as { replyTo?: { messageId: string; snippet: string; author: string } };
    expect(sentPayload.replyTo).toMatchObject({ messageId: 'm-orig', snippet: 'Original question', author: 'Oluwatobi' });
    expect(pgQuery.mock.calls.some(([sql, params]) => String(sql).includes('UPDATE messages SET external_id') && params?.[0] === 'tg:439310446:77')).toBe(true);
  });

  it('404s when the quoted message is not in the conversation', async () => {
    const pgQuery = vi.fn().mockResolvedValue({ rows: [] });
    const app = await createApp();
    app.locals.pg = { query: pgQuery };
    const res = await request(app)
      .post('/api/conversations/convo-tg/messages')
      .send({ body: 'hi', replyToMessageId: 'missing-message' });
    expect(res.status).toBe(404);
    expect(res.body.code).toBe('REPLY_TARGET_NOT_FOUND');
    expect(mockLocalSendMessage).not.toHaveBeenCalled();
  });

  it('sends Telegram agent reactions through setMessageReaction', async () => {
    mockSendTelegramReaction.mockResolvedValue({ ok: true });
    const pgQuery = vi.fn(async (sql: string) => {
      if (sql.includes('FROM messages WHERE id::text')) {
        return { rows: [{ id: 'msg-tg-1', external_id: 'tg:439310446:5', metadata: { telegram: { messageId: 5 } }, conversation_id: 'convo-tg' }] };
      }
      if (sql.includes('FROM conversations WHERE id::text')) {
        return { rows: [{ channel_id: 'ch-tg', external_id: 'telegram:439310446', participant_data: { external_id: '439310446' } }] };
      }
      if (sql.includes('FROM channels WHERE id = $1')) {
        return { rows: [{ platform: 'telegram', credentials: { _enc: 'cipher' }, platform_metadata: {} }] };
      }
      return { rows: [] };
    });
    const { decryptCredentials: decrypt } = await import('../utils/crypto') as { decryptCredentials: ReturnType<typeof vi.fn> };
    decrypt.mockReturnValue({ botToken: '123:tok' });
    const app = await createApp();
    app.locals.pg = { query: pgQuery };
    app.locals.redis = { publish: vi.fn().mockResolvedValue(1) };

    const res = await request(app)
      .post('/api/conversations/convo-tg/messages/msg-tg-1/reaction')
      .send({ emoji: '😂' });

    expect(res.status).toBe(200);
    expect(res.body.reaction).toBe('😂');
    expect(mockSendTelegramReaction).toHaveBeenCalledWith('123:tok', '439310446', 5, '😂');
  });
});
