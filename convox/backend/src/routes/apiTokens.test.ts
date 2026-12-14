import { describe, it, expect, vi, beforeEach } from 'vitest';
import express, { Express } from 'express';
import request from 'supertest';

vi.mock('../config/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

vi.mock('../middleware/auth', () => ({
  authMiddleware: () => (req: any, _res: any, next: any) => {
    const tier = ((globalThis as Record<string, unknown>).__testTier as string) || 'business';
    req.auth = { userId: 'user-1', userEmail: 'owner@acme.test', accountId: 'acct-1', workspaceId: 'ws-1', plan: { tier, status: 'active', level: tier === 'business' ? 2 : 0 } };
    next();
  },
}));

import { apiTokensRouter } from './apiTokens';

function createApp(pgQuery: ReturnType<typeof vi.fn>): Express {
  const app = express();
  app.use(express.json());
  app.locals.pg = { query: pgQuery };
  app.use('/api/account/tokens', apiTokensRouter);
  return app;
}

describe('apiTokens routes', () => {
  beforeEach(() => { vi.clearAllMocks(); (globalThis as Record<string, unknown>).__testTier = 'business'; });

  it('lists tokens without hashes', async () => {
    const q = vi.fn().mockResolvedValue({ rows: [{ id: 't1', name: 'CI', token_prefix: 'cx_ab12cd34', last_used_at: null, created_at: '2026-12-14T00:00:00Z' }] });
    const res = await request(createApp(q)).get('/api/account/tokens');
    expect(res.status).toBe(200);
    expect(res.body.tokens).toHaveLength(1);
    expect(res.body.tokens[0].prefix).toBe('cx_ab12cd34');
    expect(JSON.stringify(res.body)).not.toContain('token_hash');
  });

  it('402s when the plan lacks api_access (starter)', async () => {
    (globalThis as Record<string, unknown>).__testTier = 'starter';
    const q = vi.fn().mockResolvedValue({ rows: [{}] });
    const res = await request(createApp(q)).post('/api/account/tokens').send({ name: 'Nope' });
    expect(res.status).toBe(402);
    expect(res.body.code).toBe('FEATURE_NOT_INCLUDED');
    expect(res.body.feature).toBe('api_access');
  });

  it('creates a token and returns the plaintext exactly once', async () => {
    const q = vi.fn().mockResolvedValue({ rows: [{ id: 't2', name: 'Reporting', token_prefix: 'cx_12345678', last_used_at: null, created_at: '2026-12-14T00:00:00Z' }] });
    const res = await request(createApp(q)).post('/api/account/tokens').send({ name: 'Reporting' });
    expect(res.status).toBe(201);
    expect(res.body.token).toMatch(/^cx_[0-9a-f]{48}$/);
    const insert = q.mock.calls.find((c) => String(c[0]).includes('INSERT INTO api_tokens'));
    expect(insert).toBeDefined();
    // stored value is the sha256 hash, never the plaintext
    const stored = String(insert![1][3]);
    expect(stored).toMatch(/^[0-9a-f]{64}$/);
    expect(stored).not.toContain(res.body.token);
  });

  it('revokes a token', async () => {
    const q = vi.fn().mockResolvedValue({ rowCount: 1 });
    const res = await request(createApp(q)).delete('/api/account/tokens/t1');
    expect(res.status).toBe(200);
    expect(res.body.revoked).toBe(true);
  });

  it('404s when revoking an unknown token', async () => {
    const q = vi.fn().mockResolvedValue({ rowCount: 0 });
    const res = await request(createApp(q)).delete('/api/account/tokens/nope');
    expect(res.status).toBe(404);
  });

  it('rejects management calls made with a cx_ API token', async () => {
    const q = vi.fn();
    const res = await request(createApp(q)).get('/api/account/tokens').set('Authorization', 'Bearer cx_whatever');
    expect(res.status).toBe(403);
    expect(q).not.toHaveBeenCalled();
  });
});
