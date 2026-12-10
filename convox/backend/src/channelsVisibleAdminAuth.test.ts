import { describe, it, expect, vi, beforeEach } from 'vitest';
import express, { Express } from 'express';
import request from 'supertest';
import type { Pool } from 'pg';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

/**
 * Regression guards for the two staging outages:
 * 1. FB/IG tiles missing — channels list filtered `workspace_id = $2`, which
 *    never matches NULL workspaces (super's account). Must be NULL-safe.
 * 2. Admin Console login loop — adminConsoleRouter ran superAdminMiddleware
 *    with no authMiddleware, so req.auth was always undefined → 401 → the SPA
 *    treated it as session expiry and bounced to login.
 */

const mockAuthMiddleware = vi.fn();
vi.mock('./middleware/auth', () => ({
  authMiddleware: () => mockAuthMiddleware,
}));

function srcOf(file: string): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  return readFileSync(path.join(here, file), 'utf8');
}

describe('channel workspace scoping is NULL-safe', () => {
  it('list query uses IS NOT DISTINCT FROM for workspace_id', () => {
    const src = srcOf('./routes/channels.ts');
    expect(src).not.toMatch(/workspace_id = \$/);
    expect(src).toContain('workspace_id IS NOT DISTINCT FROM $');
  });

  it('GET /api/channels returns rows for NULL-workspace accounts', async () => {
    const { channelsRouter } = await import('./routes/channels');
    const queryMock = vi.fn().mockResolvedValueOnce({
      rows: [
        {
          id: 'ch-9', name: 'Messenger — Bluespace Platform', platform: 'facebook',
          platform_metadata: { oauth: true }, credentials: {},
          is_active: true, connection_status: 'connected',
          portal_inbox_id: null, connection_error: null,
          last_connected_at: null, account_id: 'acct-1',
          created_at: '2026-12-10T00:00:00Z', updated_at: '2026-12-10T00:00:00Z',
        },
      ],
    });
    const app: Express = express();
    app.use(express.json());
    app.locals.pg = { query: queryMock } as unknown as Pool;
    mockAuthMiddleware.mockImplementation((req: any, _res: any, next: any) => {
      req.auth = {
        userId: 'user-1', userEmail: 'super@bluespace.ng', accountId: 'acct-1',
        accountName: 'Bluespace Platform', workspaceId: null,
        plan: { tier: 'business', status: 'active', level: 2 },
      };
      next();
    });
    app.use('/api/channels', channelsRouter);

    const res = await request(app).get('/api/channels');
    expect(res.status).toBe(200);
    expect(res.body.channels).toHaveLength(1);
    expect(res.body.channels[0].platform).toBe('facebook');
    const sql = String(queryMock.mock.calls[0]?.[0] ?? '');
    expect(sql).toContain('IS NOT DISTINCT FROM');
  });
});

describe('admin console auth chain', () => {
  it('runs authMiddleware before superAdminMiddleware', () => {
    const src = srcOf('./routes/adminConsole.ts');
    const authIdx = src.indexOf('authMiddleware(true)');
    const gateIdx = src.indexOf('superAdminMiddleware()');
    expect(authIdx).toBeGreaterThanOrEqual(0);
    expect(gateIdx).toBeGreaterThanOrEqual(0);
    expect(authIdx).toBeLessThan(gateIdx);
  });
});

beforeEach(() => {
  vi.clearAllMocks();
});
