import { describe, it, expect, vi } from 'vitest';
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

function injectAuth() {
  mockAuthMiddleware.mockImplementation((req: any, _res: any, next: any) => {
    req.auth = {
      userId: 'user-1', userEmail: 'a@b.co', accountId: 'acct-1',
      accountName: 'Test', workspaceId: 'ws-1',
      plan: { tier: 'business', status: 'active', level: 2 },
    };
    next();
  });
}

async function companiesApp(queryMock: ReturnType<typeof vi.fn>): Promise<Express> {
  const { companiesRouter } = await import('./companies');
  const app = express();
  app.use(express.json());
  app.locals.pg = { query: queryMock };
  app.use('/api/companies', companiesRouter);
  return app;
}

describe('companiesRouter', () => {
  it('lists companies with staff/customer counts', async () => {
    const queryMock = vi.fn(async () => ({
      rows: [{ id: 'co-1', name: 'Acme', domain: 'acme.test', contacts: 3, staff_count: 1, customer_count: 2 }],
    }));
    const app = await companiesApp(queryMock);
    injectAuth();
    const res = await request(app).get('/api/companies?search=acme');
    expect(res.status).toBe(200);
    expect(res.body.companies[0]).toMatchObject({ name: 'Acme', staff_count: 1, customer_count: 2 });
    const [sql, params] = queryMock.mock.calls[0] as unknown as [string, unknown[]];
    expect(sql).toContain('FROM companies co');
    expect(params).toEqual(['acct-1', 'ws-1', 'acme']);
  });

  it('creates a company and rejects duplicate names', async () => {
    const queryMock = vi.fn(async (sql: string) => {
      if (sql.includes('SELECT id FROM companies')) return { rows: [] };
      if (sql.includes('INSERT INTO companies')) {
        return { rows: [{ id: 'co-new', name: 'Acme', domain: 'acme.test', email: 'hi@acme.test' }] };
      }
      return { rows: [] };
    });
    const app = await companiesApp(queryMock);
    injectAuth();
    const res = await request(app).post('/api/companies').send({ name: 'Acme', domain: 'acme.test', email: 'hi@acme.test' });
    expect(res.status).toBe(201);
    expect(res.body.company.id).toBe('co-new');

    const dupMock = vi.fn(async () => ({ rows: [{ id: 'co-1' }] }));
    const dupApp = await companiesApp(dupMock);
    injectAuth();
    const dup = await request(dupApp).post('/api/companies').send({ name: 'Acme' });
    expect(dup.status).toBe(409);
  });

  it('links a contact as staff and returns linked people with roles', async () => {
    const queryMock = vi.fn(async (sql: string) => {
      if (sql.includes('SELECT id, name FROM companies')) return { rows: [{ id: 'co-1', name: 'Acme' }] };
      if (sql.includes('UPDATE contacts') && sql.includes('RETURNING *')) {
        return { rows: [{ id: 'ct-1', name: 'Ada', company_id: 'co-1', company_role: 'staff' }] };
      }
      if (sql.includes('FROM companies')) return { rows: [] };
      return { rows: [] };
    });
    const app = await companiesApp(queryMock);
    injectAuth();
    const res = await request(app).post('/api/companies/co-1/contacts').send({ contactId: 'ct-1', role: 'staff' });
    expect(res.status).toBe(200);
    expect(res.body.contact).toMatchObject({ company_role: 'staff' });
    const update = queryMock.mock.calls.find((c) => String(c[0]).includes('UPDATE contacts')) as unknown as [string, unknown[]];
    expect(update[1][1]).toBe('staff');
  });

  it('updates company fields and unlinks contacts on delete', async () => {
    const queryMock = vi.fn(async (sql: string) => {
      if (sql.includes('SELECT id FROM companies')) return { rows: [{ id: 'co-1' }] };
      if (sql.includes('UPDATE companies')) return { rows: [{ id: 'co-1', name: 'Acme Ltd', industry: 'Retail' }] };
      if (sql.includes('UPDATE contacts')) return { rows: [] };
      return { rows: [] };
    });
    const app = await companiesApp(queryMock);
    injectAuth();
    const patch = await request(app).patch('/api/companies/co-1').send({ name: 'Acme Ltd', industry: 'Retail' });
    expect(patch.status).toBe(200);
    expect(patch.body.company.name).toBe('Acme Ltd');
    const del = await request(app).delete('/api/companies/co-1');
    expect(del.status).toBe(200);
    expect(del.body.deleted).toBe(true);
  });
});
