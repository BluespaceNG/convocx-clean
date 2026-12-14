import { describe, it, expect, vi, beforeEach } from 'vitest';
import express, { Express } from 'express';
import request from 'supertest';
import type { Pool } from 'pg';

vi.mock('../config', () => ({
  config: {
    jwt: { secret: 'test-secret', expiresIn: '7d' },
    frontendUrl: 'http://localhost:3000',
  },
}));

vi.mock('../config/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

const mockAuthMiddleware = vi.fn();
vi.mock('../middleware/auth', () => ({
  authMiddleware: () => mockAuthMiddleware,
}));

function authAs(role: string) {
  mockAuthMiddleware.mockImplementation((req: any, _res: any, next: any) => {
    req.auth = {
      userId: 'admin-1',
      userEmail: 'admin@test.com',
      accountId: 'acct-1',
      accountName: 'TestCo',
      workspaceId: 'ws-1',
      role,
      isSuperAdmin: false,
      plan: { tier: 'business', status: 'active', level: 2 },
      createdAt: '2025-01-01T00:00:00Z',
      nextPaymentDate: null,
      subscriptionCode: null,
    };
    next();
  });
}

function pgMock(): Pool {
  const query = vi.fn(async (sql: string) => {
    const s = String(sql);
    if (s.includes('enterprise_plans')) return { rows: [{}] };
    if (s.includes('COUNT') && s.includes('FROM users')) return { rows: [{ count: 1 }] };
    if (s.includes('COUNT') && s.includes('team_invites')) return { rows: [{ count: 0 }] };
    if (s.includes('FROM teams') && s.includes('SELECT') && s.includes('ORDER BY')) {
      return { rows: [{ id: 'dept-1', name: 'Support', description: null, created_at: '2026-01-01' }] };
    }
    if (s.includes('team_members') && s.includes('JOIN users')) return { rows: [] };
    if (s.includes('SELECT id FROM teams')) return { rows: [{ id: 'dept-1' }] };
    if (s.includes('SELECT id FROM users WHERE id')) return { rows: [{ id: 'user-9' }] };
    if (s.includes('INSERT INTO teams')) return { rows: [{ id: 'dept-1', name: 'Support', description: null }] };
    if (s.includes('INSERT INTO team_members')) return { rows: [], rowCount: 1 };
    if (s.includes('INSERT INTO users')) {
      return { rows: [{ id: 'user-9', email: 'agent@test.com', display_name: 'Agent One', role: 'agent', created_at: '2026-01-01' }] };
    }
    if (s.includes('SELECT id FROM users WHERE email')) return { rows: [] };
    if (s.includes('DELETE FROM teams')) return { rows: [], rowCount: 1 };
    return { rows: [], rowCount: 0 };
  });
  return { query, connect: vi.fn(), end: vi.fn(), on: vi.fn(), totalCount: 0, idleCount: 0, waitingCount: 0, options: {}, version: '16' } as unknown as Pool;
}

async function createApp(): Promise<Express> {
  const { teamRouter } = await import('./team');
  const app = express();
  app.use(express.json());
  app.locals.pg = pgMock();
  app.use('/api/teams', teamRouter);
  return app;
}

describe('Departments + direct member add', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it('admin creates a department', async () => {
    authAs('workspace_admin');
    const app = await createApp();
    const res = await request(app).post('/api/teams/departments').send({ name: 'Support' });
    expect(res.status).toBe(201);
    expect(res.body.department.name).toBe('Support');
    expect(res.body.department.members).toEqual([]);
  });

  it('agent cannot create a department (403)', async () => {
    authAs('agent');
    const app = await createApp();
    const res = await request(app).post('/api/teams/departments').send({ name: 'Support' });
    expect(res.status).toBe(403);
  });

  it('lists departments with members', async () => {
    authAs('agent');
    const app = await createApp();
    const res = await request(app).get('/api/teams/departments');
    expect(res.status).toBe(200);
    expect(res.body.departments[0].name).toBe('Support');
    expect(Array.isArray(res.body.departments[0].members)).toBe(true);
  });

  it('admin adds a member to a department', async () => {
    authAs('workspace_admin');
    const app = await createApp();
    const res = await request(app)
      .post('/api/teams/departments/22222222-2222-4222-8222-222222222222/members')
      .send({ userId: '11111111-1111-4111-8111-111111111111' });
    expect(res.status).toBe(201);
    expect(res.body.added).toBe(true);
  });

  it('admin directly adds an agent user with a temporary password', async () => {
    authAs('workspace_admin');
    const app = await createApp();
    const res = await request(app)
      .post('/api/teams/members')
      .send({ email: 'agent@test.com', displayName: 'Agent One', role: 'agent' });
    expect(res.status).toBe(201);
    expect(res.body.member.email).toBe('agent@test.com');
    expect(typeof res.body.temporaryPassword).toBe('string');
    expect(res.body.temporaryPassword.length).toBeGreaterThan(8);
  });

  it('agent cannot directly add users (403)', async () => {
    authAs('agent');
    const app = await createApp();
    const res = await request(app)
      .post('/api/teams/members')
      .send({ email: 'agent@test.com', displayName: 'Agent One' });
    expect(res.status).toBe(403);
  });
});
