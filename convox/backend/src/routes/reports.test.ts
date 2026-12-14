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

import { reportsRouter } from './reports';

function createApp(pgQuery: ReturnType<typeof vi.fn>): Express {
  const app = express();
  app.use(express.json());
  app.locals.pg = { query: pgQuery };
  app.use('/api/reports', reportsRouter);
  return app;
}

describe('reports summary', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it('aggregates server-side across ALL conversations (no 150 cap)', async () => {
    const q = vi.fn(async (sql: string) => {
      if (sql.includes('AS total')) return { rows: [{ total: 5000, unassigned: 900, unread: 120, starred: 42 }] };
      if (sql.includes('to_char')) return { rows: [{ day: new Date().toISOString().slice(0, 10), count: 17 }] };
      if (sql.includes('GROUP BY status')) return { rows: [{ status: 'open', count: 3000 }, { status: 'resolved', count: 2000 }] };
      if (sql.includes('GROUP BY 1')) return { rows: [{ channel: 'whatsapp', count: 2500 }, { channel: 'email', count: 2500 }] };
      return { rows: [] };
    });
    const res = await request(createApp(q)).get('/api/reports/summary');
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(5000);
    expect(res.body.open).toBe(3000);
    expect(res.body.resolved).toBe(2000);
    expect(res.body.resolutionRate).toBe(40);
    expect(res.body.unassigned).toBe(900);
    expect(res.body.days).toHaveLength(14);
    expect(res.body.days[13].count).toBe(17);
  });

  it('zero-conversation workspace returns zeros, not NaN', async () => {
    const q = vi.fn(async (sql: string) => {
      if (sql.includes('AS total')) return { rows: [{ total: 0, unassigned: 0, unread: 0, starred: 0 }] };
      return { rows: [] };
    });
    const res = await request(createApp(q)).get('/api/reports/summary');
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(0);
    expect(res.body.resolutionRate).toBe(0);
    expect(res.body.days).toHaveLength(14);
  });
});
