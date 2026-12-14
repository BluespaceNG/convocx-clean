import { describe, it, expect, vi, beforeEach } from 'vitest';
import express, { Express } from 'express';
import request from 'supertest';

vi.mock('../config/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

vi.mock('../middleware/auth', () => ({
  authMiddleware: () => (req: any, _res: any, next: any) => {
    req.auth = { userId: 'user-1', accountId: 'acct-1', workspaceId: 'ws-1' };
    next();
  },
}));

import { knowledgeRouter } from './knowledge';

function createApp(pgQuery: ReturnType<typeof vi.fn>): Express {
  const app = express();
  app.use(express.json());
  app.locals.pg = { query: pgQuery };
  app.use('/api/knowledge', knowledgeRouter);
  return app;
}

describe('knowledge routes', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it('lists articles', async () => {
    const q = vi.fn().mockResolvedValue({ rows: [{ id: 'a1', title: 'SLA', category: 'Policies', body: '4h', created_at: 'x', updated_at: 'y' }] });
    const res = await request(createApp(q)).get('/api/knowledge');
    expect(res.status).toBe(200);
    expect(res.body.articles).toHaveLength(1);
  });

  it('creates an article scoped to the session workspace', async () => {
    const q = vi.fn().mockResolvedValue({ rows: [{ id: 'a2', title: 'T', category: 'General', body: 'B', created_at: 'x', updated_at: 'y' }] });
    const res = await request(createApp(q)).post('/api/knowledge').send({ title: 'T', category: 'General', body: 'B' });
    expect(res.status).toBe(201);
    const insert = q.mock.calls.find((c) => String(c[0]).includes('INSERT INTO knowledge_articles'));
    expect(insert![1][1]).toBe('ws-1');
  });

  it('422s without title/body', async () => {
    const q = vi.fn();
    const res = await request(createApp(q)).post('/api/knowledge').send({ title: '' });
    expect(res.status).toBe(422);
  });

  it('deletes an article', async () => {
    const q = vi.fn().mockResolvedValue({ rowCount: 1 });
    const res = await request(createApp(q)).delete('/api/knowledge/a1');
    expect(res.status).toBe(200);
    expect(res.body.deleted).toBe(true);
  });
});
