import { describe, it, expect, vi, beforeEach } from 'vitest';
import express, { Express } from 'express';
import request from 'supertest';

vi.mock('../config', () => ({
  config: { jwt: { secret: 'test-secret-at-least-32-chars-long!!' }, encryptionKey: 'a'.repeat(64) },
}));
vi.mock('../config/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));
const mockAuthMiddleware = vi.hoisted(() => vi.fn());
vi.mock('../middleware/auth', () => ({ authMiddleware: () => mockAuthMiddleware }));

const svc = vi.hoisted(() => ({
  saveMemory: vi.fn(),
  extractMemoriesFromText: vi.fn(),
  extractMemoriesFromConversation: vi.fn(),
  extractMemoriesFromContactChats: vi.fn(),
}));
vi.mock('../services/aiMemory', async () => {
  const actual = await vi.importActual<typeof import('../services/aiMemory')>('../services/aiMemory');
  return { ...actual, ...svc };
});

function injectAuth() {
  mockAuthMiddleware.mockImplementation((req: any, _res: any, next: any) => {
    req.auth = { userId: 'user-1', userEmail: 'a@b.co', accountId: 'acct-1', workspaceId: 'ws-1', role: 'workspace_admin' };
    next();
  });
}

async function app(queryMock: ReturnType<typeof vi.fn>): Promise<Express> {
  const { aiMemoriesRouter } = await import('./aiMemories');
  const a = express();
  a.use(express.json());
  a.locals.pg = { query: queryMock };
  a.use('/api/ai/memories', aiMemoriesRouter);
  return a;
}

const memory = {
  id: 'mem-1', account_id: 'acct-1', workspace_id: 'ws-1', contact_id: 'ct-1', company_id: null,
  source: 'chat', kind: 'preference', content: 'Prefers email follow-ups', confidence: 0.9,
  active: true, created_at: '2026-12-17T10:00:00Z', contact_name: 'Ada Lovelace', company_name: null,
};

describe('aiMemoriesRouter', () => {
  beforeEach(() => { vi.clearAllMocks(); injectAuth(); });

  it('lists memories with counts and contact/kind filters', async () => {
    const queryMock = vi.fn(async () => ({ rows: [memory] }));
    const a = await app(queryMock);
    const res = await request(a).get('/api/ai/memories?contact_id=ct-1&kind=preference&limit=25');
    expect(res.status).toBe(200);
    expect(res.body.memories).toHaveLength(1);
    expect(res.body.summary).toEqual({ total: 1, byKind: { preference: 1 }, bySource: { chat: 1 } });
    const [sql, params] = queryMock.mock.calls.find((c) => String(c[0]).includes('FROM ai_memories m')) as unknown as [string, unknown[]];
    expect(sql).toContain('FROM ai_memories m');
    expect(params).toEqual(['acct-1', 'ws-1', 'ct-1', 'preference', 25]);
  });

  it('creates a manual memory, updates it and deletes it', async () => {
    svc.saveMemory.mockResolvedValue(memory);
    const queryMock = vi.fn(async (sql: string) => {
      if (sql.includes('UPDATE ai_memories')) return { rows: [{ ...memory, content: 'Updated', kind: 'fact' }] };
      if (sql.includes('DELETE FROM ai_memories')) return { rowCount: 1 };
      return { rows: [] };
    });
    const a = await app(queryMock);
    const created = await request(a).post('/api/ai/memories').send({ content: 'Prefers email follow-ups', kind: 'preference', contactId: '11111111-1111-4111-8111-111111111111' });
    expect(created.status).toBe(201);
    expect(created.body.memory.id).toBe('mem-1');
    expect(svc.saveMemory).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      accountId: 'acct-1', workspaceId: 'ws-1', contactId: '11111111-1111-4111-8111-111111111111', source: 'manual', content: 'Prefers email follow-ups',
    }));

    const patched = await request(a).patch('/api/ai/memories/mem-1').send({ content: 'Updated', kind: 'fact' });
    expect(patched.status).toBe(200);
    expect(patched.body.memory.content).toBe('Updated');
    const update = queryMock.mock.calls.find(([sql]) => String(sql).includes('UPDATE ai_memories')) as unknown as [string, unknown[]];
    expect(update[1]).toContain('Updated');
    expect(update[1]).toContain('fact');

    const del = await request(a).delete('/api/ai/memories/mem-1');
    expect(del.status).toBe(200);
    expect(del.body.deleted).toBe(true);
  });

  it('learns from text/chats/conversations and validates the input', async () => {
    svc.extractMemoriesFromText.mockResolvedValue({ memories: [memory], mode: 'rules' });
    svc.extractMemoriesFromContactChats.mockResolvedValue({ memories: [memory, memory], mode: 'rules' });
    svc.extractMemoriesFromConversation.mockResolvedValue({ memories: [memory], mode: 'token' });
    const queryMock = vi.fn(async (sql: string) => {
      if (sql.includes('FROM contacts')) return { rows: [{ '?column?': 1 }] };
      if (sql.includes('FROM conversations')) return { rows: [{ id: 'conv-1' }] };
      return { rows: [] };
    });
    const a = await app(queryMock);
    const textRes = await request(a).post('/api/ai/memories/learn').send({ text: 'I prefer WhatsApp and my email is ada@example.com', contactId: '11111111-1111-4111-8111-111111111111' });
    expect(textRes.status).toBe(200);
    expect(textRes.body.saved).toBe(1);
    expect(svc.extractMemoriesFromText).toHaveBeenCalled();

    const contactRes = await request(a).post('/api/ai/memories/learn').send({ contactId: '11111111-1111-4111-8111-111111111111' });
    expect(contactRes.status).toBe(200);
    expect(contactRes.body.saved).toBe(2);
    expect(svc.extractMemoriesFromContactChats).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ contactId: '11111111-1111-4111-8111-111111111111' }));

    const convoRes = await request(a).post('/api/ai/memories/learn').send({ conversationId: '22222222-2222-4222-8222-222222222222' });
    expect(convoRes.status).toBe(200);
    expect(convoRes.body.mode).toBe('token');

    const bad = await request(a).post('/api/ai/memories/learn').send({});
    expect(bad.status).toBe(422);
  });
});
