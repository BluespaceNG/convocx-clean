import { describe, it, expect, vi } from 'vitest';
import express, { Express } from 'express';
import request from 'supertest';

vi.mock('../config/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

vi.mock('../middleware/auth', () => ({
  authMiddleware: () => (req: any, _res: any, next: any) => {
    req.auth = { userId: 'user-1', userEmail: 'a@b.co', accountId: 'acct-1', workspaceId: 'ws-1' };
    next();
  },
}));

async function searchApp(queryMock: ReturnType<typeof vi.fn>): Promise<Express> {
  const { globalSearchRouter } = await import('./globalSearch');
  const app = express();
  app.locals.pg = { query: queryMock };
  app.use('/api/search', globalSearchRouter);
  return app;
}

describe('global search route', () => {
  it('returns no results for queries shorter than two characters', async () => {
    const queryMock = vi.fn();
    const app = await searchApp(queryMock);
    const res = await request(app).get('/api/search?q=a');
    expect(res.status).toBe(200);
    expect(res.body.results).toEqual([]);
    expect(queryMock).not.toHaveBeenCalled();
  });

  it('searches conversations, messages, contacts, companies, articles, templates and campaigns', async () => {
    const queryMock = vi.fn(async (sql: string) => {
      if (sql.includes('FROM conversations c LEFT JOIN channels')) {
        return { rows: [{ id: 'conv-1', subject: 'Order issue', status: 'open', channel_name: 'Email', channel_platform: 'email', customer_name: 'Ada', participant_data: { name: 'Ada' }, last_message_at: '2026-12-17T00:00:00Z' }] };
      }
      if (sql.includes('FROM messages m')) {
        return { rows: [{ id: 'msg-1', conversation_id: 'conv-1', body: 'My order is late', direction: 'inbound', created_at: '2026-12-17T00:01:00Z', subject: 'Order issue', participant_data: { name: 'Ada' }, channel_platform: 'email' }] };
      }
      if (sql.includes('FROM contacts ct')) {
        return { rows: [{ id: 'ct-1', name: 'Ada Lovelace', email: 'ada@example.com', phone: null, company: 'Analytical', company_id: 'co-1' }] };
      }
      if (sql.includes('FROM companies co')) {
        return { rows: [{ id: 'co-1', name: 'Analytical Engines', domain: 'ae.test', email: null, phone: null }] };
      }
      if (sql.includes('FROM knowledge_articles')) {
        return { rows: [{ id: 'kb-1', title: 'Late order policy', category: 'Orders', updated_at: '2026-12-16T00:00:00Z' }] };
      }
      if (sql.includes('FROM message_templates')) {
        return { rows: [{ id: 'tpl-1', name: 'Order update', platform: 'email', category: 'Orders', updated_at: '2026-12-16T00:00:00Z' }] };
      }
      if (sql.includes('FROM campaigns')) {
        return { rows: [{ id: 'cmp-1', name: 'Late order blast', status: 'draft', updated_at: '2026-12-16T00:00:00Z' }] };
      }
      return { rows: [] };
    });
    const app = await searchApp(queryMock);
    const res = await request(app).get('/api/search?q=order&limit=4');
    expect(res.status).toBe(200);
    expect(queryMock).toHaveBeenCalledTimes(7);
    const types = res.body.results.map((r: { type: string }) => r.type).sort();
    expect(types).toEqual(['article', 'campaign', 'company', 'contact', 'conversation', 'message', 'template']);
    const msg = res.body.results.find((r: { type: string }) => r.type === 'message');
    expect(msg).toMatchObject({ conversationId: 'conv-1', title: 'My order is late' });
    const conv = res.body.results.find((r: { type: string }) => r.type === 'conversation');
    expect(conv).toMatchObject({ id: 'conv-1', conversationId: 'conv-1', title: 'Order issue' });
  });

  it('scopes every query to the session account and workspace', async () => {
    const queryMock = vi.fn(async () => ({ rows: [] }));
    const app = await searchApp(queryMock);
    const res = await request(app).get('/api/search?q=hello');
    expect(res.status).toBe(200);
    for (const call of queryMock.mock.calls) {
      expect(call[1]?.[0]).toBe('acct-1');
      expect(call[1]?.[1]).toBe('ws-1');
    }
  });
});
