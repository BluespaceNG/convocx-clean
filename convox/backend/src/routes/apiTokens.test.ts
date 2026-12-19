import { describe, it, expect, vi, beforeEach } from 'vitest';
import express, { Express } from 'express';
import request from 'supertest';

vi.mock('../config/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));
vi.mock('bcryptjs', () => ({
  default: { compare: vi.fn(async (password: string) => password === 'account-pass') },
}));

vi.mock('../middleware/auth', () => ({
  authMiddleware: () => (req: any, _res: any, next: any) => {
    const tier = ((globalThis as Record<string, unknown>).__testTier as string) || 'business';
    req.auth = { userId: 'user-1', userEmail: 'owner@acme.test', accountId: 'acct-1', workspaceId: 'ws-1', plan: { tier, status: 'active', level: tier === 'business' ? 2 : 0 } };
    next();
  },
}));

import { apiTokensRouter } from './apiTokens';

function qWithUser(handler: (sql: string, params: unknown[]) => Promise<Record<string, unknown>>) {
  return vi.fn(async (sql: string, params: unknown[] = []) => {
    if (sql.includes('SELECT password_hash FROM users')) return { rows: [{ password_hash: 'hashed' }] };
    return handler(sql, params);
  });
}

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
    const q = vi.fn().mockResolvedValue({ rows: [{ id: 't1', name: 'CI', token_prefix: 'cx_ab12cd34', last_used_at: null, expires_at: '2027-03-14T00:00:00Z', created_at: '2026-12-14T00:00:00Z' }] });
    const res = await request(createApp(q)).get('/api/account/tokens');
    expect(res.status).toBe(200);
    expect(res.body.tokens).toHaveLength(1);
    expect(res.body.tokens[0].prefix).toBe('cx_ab12cd34');
    expect(res.body.tokens[0].expiresAt).toBe('2027-03-14T00:00:00Z');
    expect(res.body.tokens[0].expired).toBe(false);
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
    const q = qWithUser(async () => ({ rows: [{ id: 't2', name: 'Reporting', token_prefix: 'cx_12345678', last_used_at: null, created_at: '2026-12-14T00:00:00Z' }] }));
    const res = await request(createApp(q)).post('/api/account/tokens').send({ name: 'Reporting', password: 'account-pass' });
    expect(res.status).toBe(201);
    expect(res.body.token).toMatch(/^cx_[0-9a-f]{48}$/);
    const insert = q.mock.calls.find((c) => String(c[0]).includes('INSERT INTO api_tokens'));
    expect(insert).toBeDefined();
    // stored value is the sha256 hash, never the plaintext
    const stored = String(insert![1][3]);
    expect(stored).toMatch(/^[0-9a-f]{64}$/);
    expect(stored).not.toContain(res.body.token);
  });

  it('creates tokens with optional expiry and rejects invalid expiry values', async () => {
    const q = qWithUser(async () => ({ rows: [{ id: 't3', name: 'Scoped', token_prefix: 'cx_12345678', last_used_at: null, expires_at: '2026-12-30T00:00:00Z', created_at: '2026-12-14T00:00:00Z' }] }));
    const res = await request(createApp(q)).post('/api/account/tokens').send({ name: 'Scoped', expiresInDays: 30, password: 'account-pass' });
    expect(res.status).toBe(201);
    const insert = q.mock.calls.find((c) => String(c[0]).includes('INSERT INTO api_tokens'));
    expect(insert).toBeDefined();
    expect((insert![1][6] as Date).getTime()).toBeGreaterThan(Date.now() + 29 * 86_400_000);
    const bad = await request(createApp(q)).post('/api/account/tokens').send({ name: 'Bad', expiresInDays: -5, password: 'account-pass' });
    expect(bad.status).toBe(422);
    expect(bad.body.code).toBe('TOKEN_EXPIRY_INVALID');
  });

  it('requires the current account password for token mutations', async () => {
    const q = qWithUser(async () => ({ rows: [{ id: 't2', name: 'X', token_prefix: 'cx_x', last_used_at: null, created_at: '2026-12-14T00:00:00Z' }] }));
    const missing = await request(createApp(q)).post('/api/account/tokens').send({ name: 'No password' });
    expect(missing.status).toBe(403);
    expect(missing.body.code).toBe('PASSWORD_CONFIRMATION_REQUIRED');
    const wrong = await request(createApp(q)).post('/api/account/tokens').send({ name: 'Wrong', password: 'nope' });
    expect(wrong.status).toBe(403);
    expect(wrong.body.code).toBe('PASSWORD_CONFIRMATION_FAILED');
    expect(q.mock.calls.some((c) => String(c[0]).includes('INSERT INTO api_tokens'))).toBe(false);
  });

  it('rotates a token: revokes the old row and issues a replacement once', async () => {
    const q = qWithUser(async (sql: string, params: unknown[]) => {
      if (sql.includes('SELECT id, name, expires_at, created_at FROM api_tokens')) {
        return { rows: [{ id: 't1', name: 'CI', expires_at: '2027-03-14T00:00:00Z', created_at: '2026-12-14T00:00:00Z' }] };
      }
      if (sql.includes('UPDATE api_tokens SET revoked_at = NOW()')) return { rows: [{ id: 't1' }] };
      if (sql.includes('INSERT INTO api_tokens')) {
        return { rows: [{ id: 't-new', name: params[2], token_prefix: 'cx_newtoken12', last_used_at: null, expires_at: params[6], rotated_from: params[7], created_at: '2026-12-19T00:00:00Z' }] };
      }
      return { rows: [] };
    });
    const res = await request(createApp(q)).post('/api/account/tokens/t1/rotate').send({ password: 'account-pass' });
    expect(res.status).toBe(201);
    expect(res.body.token).toMatch(/^cx_[0-9a-f]{48}$/);
    expect(res.body.apiToken.rotatedFrom).toBe('t1');
    expect(q.mock.calls.some((c) => String(c[0]).includes('UPDATE api_tokens SET revoked_at = NOW()'))).toBe(true);
    const insert = q.mock.calls.find((c) => String(c[0]).includes('INSERT INTO api_tokens'));
    expect(insert![1][7]).toBe('t1');
    // Preserved original 90-day lifetime from now, not the old absolute date.
    expect((insert![1][6] as Date).getTime()).toBeGreaterThan(Date.now() + 89 * 86_400_000);
  });

  it('404s when rotating a missing token', async () => {
    const q = qWithUser(async () => ({ rows: [] }));
    const res = await request(createApp(q)).post('/api/account/tokens/nope/rotate').send({ password: 'account-pass' });
    expect(res.status).toBe(404);
  });

  it('revokes a token', async () => {
    const q = qWithUser(async () => ({ rowCount: 1 }));
    const res = await request(createApp(q)).delete('/api/account/tokens/t1').send({ password: 'account-pass' });
    expect(res.status).toBe(200);
    expect(res.body.revoked).toBe(true);
  });

  it('404s when revoking an unknown token', async () => {
    const q = qWithUser(async () => ({ rowCount: 0 }));
    const res = await request(createApp(q)).delete('/api/account/tokens/nope').send({ password: 'account-pass' });
    expect(res.status).toBe(404);
  });

  it('rejects management calls made with a cx_ API token', async () => {
    const q = vi.fn();
    const res = await request(createApp(q)).get('/api/account/tokens').set('Authorization', 'Bearer cx_whatever');
    expect(res.status).toBe(403);
    expect(q).not.toHaveBeenCalled();
  });
});
