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

function injectAuth(role = 'workspace_admin') {
  mockAuthMiddleware.mockImplementation((req: any, _res: any, next: any) => {
    req.auth = {
      userId: 'user-1', userEmail: 'a@b.co', accountId: 'acct-1',
      accountName: 'Test', workspaceId: 'ws-1', role,
      plan: { tier: 'business', status: 'active', level: 2 },
    };
    next();
  });
}

async function tasksApp(queryMock: ReturnType<typeof vi.fn>): Promise<Express> {
  const { crmTasksRouter } = await import('./crmTasks');
  const app = express();
  app.use(express.json());
  app.locals.pg = { query: queryMock };
  app.use('/api/crm/tasks', crmTasksRouter);
  return app;
}

const taskRow = {
  id: 'task-1', account_id: 'acct-1', workspace_id: 'ws-1', contact_id: 'ct-1',
  title: 'Follow up on invoice', notes: null, due_at: '2026-12-20T10:00:00.000Z',
  status: 'open', priority: 'high', assigned_to: 'user-1', assigned_to_name: 'Ada Agent',
  created_at: '2026-12-17T10:00:00.000Z', completed_at: null,
};

describe('crmTasksRouter', () => {
  beforeEach(() => vi.clearAllMocks());

  it('lists tasks scoped to the workspace with contact/status/assignee filters', async () => {
    const queryMock = vi.fn(async () => ({ rows: [taskRow] }));
    const app = await tasksApp(queryMock);
    injectAuth();
    const res = await request(app).get('/api/crm/tasks?contact_id=ct-1&status=open&assigned_to=me');
    expect(res.status).toBe(200);
    expect(res.body.tasks).toHaveLength(1);
    expect(res.body.tasks[0].assigned_to_name).toBe('Ada Agent');
    const [sql, params] = queryMock.mock.calls.find((c) => String(c[0]).includes('FROM crm_tasks t')) as unknown as [string, unknown[]];
    expect(sql).toContain('FROM crm_tasks t');
    expect(sql).toContain('t.contact_id = $3::uuid');
    expect(sql).toContain('t.assigned_to = $5::uuid');
    expect(params).toEqual(['acct-1', 'ws-1', 'ct-1', 'open', 'user-1', 100]);
  });

  it('creates a task linked to a contact owned by the workspace', async () => {
    const queryMock = vi.fn(async (sql: string) => {
      if (sql.includes('FROM contacts')) return { rows: [{ '?column?': 1 }] };
      if (sql.includes('INSERT INTO crm_tasks')) {
        return { rows: [{ ...taskRow, id: 'task-new', title: 'Call back', assigned_to: 'user-1', status: 'open', priority: 'normal' }] };
      }
      return { rows: [] };
    });
    const app = await tasksApp(queryMock);
    injectAuth();
    const res = await request(app).post('/api/crm/tasks').send({
      title: 'Call back', contactId: '11111111-1111-4111-8111-111111111111', dueAt: '2026-12-20T10:00:00Z', priority: 'high',
    });
    expect(res.status).toBe(201);
    expect(res.body.task.title).toBe('Call back');
    const insert = queryMock.mock.calls.find((c) => String(c[0]).includes('INSERT INTO crm_tasks')) as unknown as [string, unknown[]];
    expect(insert[1]).toEqual([
      'acct-1', 'ws-1', '11111111-1111-4111-8111-111111111111', null, 'Call back', null, '2026-12-20T10:00:00.000Z',
      'open', 'high', 'user-1', 'user-1',
    ]);
    expect(insert[0]).toContain('$8::varchar');
    expect(insert[0]).toContain('CASE WHEN $8::varchar = \'done\'');
  });

  it('rejects missing title and unknown contacts', async () => {
    const queryMock = vi.fn(async () => ({ rows: [] }));
    const app = await tasksApp(queryMock);
    injectAuth();
    expect((await request(app).post('/api/crm/tasks').send({ title: '' })).status).toBe(422);
    const missing = await request(app).post('/api/crm/tasks').send({ title: 'Call', contactId: '22222222-2222-4222-8222-222222222222' });
    expect(missing.status).toBe(404);
    const badDate = await request(app).post('/api/crm/tasks').send({ title: 'Call', dueAt: 'not-a-date' });
    expect(badDate.status).toBe(422);
  });

  it('completes/reopens a task and records completed_at', async () => {
    const queryMock = vi.fn(async () => ({ rows: [{ ...taskRow, status: 'done', completed_at: '2026-12-17T11:00:00.000Z' }] }));
    const app = await tasksApp(queryMock);
    injectAuth();
    const res = await request(app).patch('/api/crm/tasks/task-1').send({ status: 'done' });
    expect(res.status).toBe(200);
    expect(res.body.task.status).toBe('done');
    const [sql] = queryMock.mock.calls.find((c) => String(c[0]).includes('status = $4::varchar')) as unknown as [string, unknown[]];
    expect(sql).toContain('status = $4::varchar');
    expect(sql).toContain('completed_at = CASE WHEN $4::varchar = \'done\'');
  });

  it('deletes a task and 404s when it does not exist', async () => {
    const okMock = vi.fn(async () => ({ rowCount: 1 }));
    const app = await tasksApp(okMock);
    injectAuth();
    const ok = await request(app).delete('/api/crm/tasks/task-1');
    expect(ok.status).toBe(200);
    expect(ok.body.deleted).toBe(true);

    const missingMock = vi.fn(async () => ({ rowCount: 0 }));
    const missingApp = await tasksApp(missingMock);
    injectAuth();
    expect((await request(missingApp).delete('/api/crm/tasks/task-x')).status).toBe(404);
  });
});
