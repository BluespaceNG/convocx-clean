import { describe, it, expect, vi } from 'vitest';
import express, { Express } from 'express';
import request from 'supertest';

vi.mock('../config/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

const mockAuthMiddleware = vi.hoisted(() => vi.fn());
vi.mock('../middleware/auth', () => ({ authMiddleware: () => mockAuthMiddleware }));

function injectAuth(role = 'workspace_admin') {
  mockAuthMiddleware.mockImplementation((req: any, _res: any, next: any) => {
    req.auth = {
      userId: 'user-1', userEmail: 'admin@example.com', accountId: 'acct-1',
      workspaceId: 'ws-1', role,
      plan: { tier: 'business', status: 'active', level: 2 },
    };
    next();
  });
}

async function auditApp(queryMock: ReturnType<typeof vi.fn>): Promise<Express> {
  const { auditLogsRouter } = await import('./auditLogs');
  const app = express();
  app.use(express.json());
  app.locals.pg = { query: queryMock };
  app.use('/api/audit-logs', auditLogsRouter);
  return app;
}

describe('audit logs route', () => {
  it('rejects non-admin roles', async () => {
    const queryMock = vi.fn();
    const app = await auditApp(queryMock);
    injectAuth('agent');
    const res = await request(app).get('/api/audit-logs');
    expect(res.status).toBe(403);
    expect(queryMock.mock.calls.some((c) => String(c[0]).includes('FROM audit_logs'))).toBe(false);
  });

  it('lists workspace audit entries with parsed metadata + actions', async () => {
    const queryMock = vi.fn(async (sql: string) => {
      if (sql.includes('COUNT(*)')) return { rows: [{ total: 1 }] };
      if (sql.includes('SELECT DISTINCT action')) return { rows: [{ action: 'contacts.create' }] };
      return {
        rows: [{
          id: 'log-1', actor_email: 'admin@example.com', actor_role: 'workspace_admin',
          action: 'contacts.create', entity_type: 'contacts', entity_id: 'ct-1',
          summary: 'POST /api/contacts', metadata: '{"statusCode":201}', ip_address: '127.0.0.1',
          created_at: '2026-12-17T00:00:00Z',
        }],
      };
    });
    const app = await auditApp(queryMock);
    injectAuth();
    const res = await request(app).get('/api/audit-logs?search=create&action=contacts.create&limit=50');
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(1);
    expect(res.body.logs[0]).toMatchObject({
      action: 'contacts.create', actor_email: 'admin@example.com', metadata: { statusCode: 201 },
    });
    expect(res.body.actions).toEqual(['contacts.create']);
    expect(queryMock.mock.calls.some((c) => c[1]?.[4] === 50)).toBe(true);
  });
});
