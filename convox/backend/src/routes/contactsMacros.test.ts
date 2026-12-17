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
      accountName: 'Test', workspaceId: null,
      plan: { tier: 'business', status: 'active', level: 2 },
    };
    next();
  });
}

async function contactsApp(queryMock: ReturnType<typeof vi.fn>): Promise<Express> {
  const { contactsRouter } = await import('./contacts');
  const app = express();
  app.use(express.json());
  app.locals.pg = { query: queryMock };
  app.use('/api/contacts', contactsRouter);
  return app;
}

async function macrosApp(queryMock: ReturnType<typeof vi.fn>): Promise<Express> {
  const { macrosRouter } = await import('./macros');
  const app = express();
  app.use(express.json());
  app.locals.pg = { query: queryMock };
  app.use('/api/macros', macrosRouter);
  return app;
}

describe('contactsRouter', () => {
  it('lists unified contacts with channels', async () => {
    const queryMock = vi.fn(async () => ({
      rows: [{ id: 'ct-1', name: 'Jane', email: 'j@x.co', phone: null, avatar_url: null, channels: ['email'], identities: 1, conversations: 2, last_activity_at: '2026-01-01T00:00:00Z' }],
    }));
    const app = await contactsApp(queryMock);
    injectAuth();
    const res = await request(app).get('/api/contacts');
    expect(res.status).toBe(200);
    expect(res.body.contacts[0].channels).toEqual(['email']);
  });

  it('exports contacts as a downloadable CSV', async () => {
    const queryMock = vi.fn(async () => ({
      rows: [{
        id: 'ct-1', name: 'Ada, Lovelace', email: 'ada@example.com', phone: '+234',
        company: 'Analytical Engines', company_role: 'staff', title: 'Engineer',
        location: 'Lagos, Nigeria', social: '{}', created_at: '2026-12-01T00:00:00Z',
      }],
    }));
    const app = await contactsApp(queryMock);
    injectAuth();
    const res = await request(app).get('/api/contacts/export?search=ada');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.headers['content-disposition']).toContain('contacts.csv');
    expect(res.text).toContain('name,email,phone,company');
    expect(res.text).toContain('"Ada, Lovelace",ada@example.com');
    const call = queryMock.mock.calls[0] as unknown as [string, unknown[]];
    expect(call[1]).toEqual(['acct-1', null, 'ada']);
  });

  it('rejects linking the same contact', async () => {
    const queryMock = vi.fn(async () => ({ rows: [] }));
    const app = await contactsApp(queryMock);
    injectAuth();
    const res = await request(app).post('/api/contacts/link').send({ targetContactId: 'a', sourceContactId: 'a' });
    expect(res.status).toBe(404);
  });

  it('validates note body', async () => {
    const queryMock = vi.fn(async () => ({ rows: [] }));
    const app = await contactsApp(queryMock);
    injectAuth();
    const res = await request(app).post('/api/contacts/ct-1/notes').send({ body: '' });
    expect(res.status).toBe(422);
  });

  it('lists connected-app records linked to a contact', async () => {
    const queryMock = vi.fn(async (sql: string) => {
      if (String(sql).includes('FROM contacts')) {
        return { rows: [{ id: 'ct-1', name: 'Ada', email: 'ada@example.com', phone: null }] };
      }
      if (String(sql).includes('FROM integration_events')) {
        return {
          rows: [{
            id: 'ev-1', provider: 'paystack', event_type: 'charge.success', created_at: '2026-12-01T10:00:00Z',
            payload: JSON.stringify({ event: 'charge.success', data: { reference: 'ref_1', status: 'success', amount: 50000, currency: 'NGN', customer: { email: 'ada@example.com' } } }),
          }],
        };
      }
      return { rows: [] };
    });
    const app = await contactsApp(queryMock);
    injectAuth();
    const res = await request(app).get('/api/contacts/ct-1/integration-events');
    expect(res.status).toBe(200);
    expect(res.body.contact.name).toBe('Ada');
    expect(res.body.events).toHaveLength(1);
    expect(res.body.events[0].record.title).toBe('Paystack payment — success');
    expect(res.body.events[0].record.amount).toBe(500);
  });

  it('saves Instagram and website social links on a contact', async () => {
    const queryMock = vi.fn(async () => ({ rows: [{ id: 'ct-1', name: 'Ada', additional_attributes: {} }] }));
    const app = await contactsApp(queryMock);
    injectAuth();
    const res = await request(app).patch('/api/contacts/ct-1').send({
      socialLinks: {
        instagram: 'https://www.instagram.com/ada',
        website: 'https://ada.example.com',
      },
    });
    expect(res.status).toBe(200);
    const update = queryMock.mock.calls.find((c) => String(c[0]).includes('UPDATE contacts'));
    expect(update).toBeTruthy();
    const payload = JSON.parse(String((update as unknown as [string, unknown[]])[1][3]));
    expect(payload.social).toEqual({
      instagram: 'https://www.instagram.com/ada',
      website: 'https://ada.example.com',
    });
  });

  it('loads a contact CRM detail without leaving an untyped unused SQL parameter', async () => {
    const queryMock = vi.fn(async (sql: string) => {
      if (sql.includes('FROM contacts WHERE id = $1::uuid')) return { rows: [{ id: 'ct-1', name: 'Ada', email: 'ada@example.com' }] };
      if (sql.includes('FROM conversations c')) return { rows: [] };
      return { rows: [] };
    });
    const app = await contactsApp(queryMock);
    injectAuth();
    const res = await request(app).get('/api/contacts/ct-1');
    expect(res.status).toBe(200);
    expect(res.body.contact.name).toBe('Ada');
    const convoCall = queryMock.mock.calls.find((c) => String(c[0]).includes('LEFT JOIN channels ch ON ch.id = c.channel_id')) as unknown as [string, unknown[]];
    expect(convoCall[0]).toContain('c.workspace_id IS NOT DISTINCT FROM $2::uuid');
    expect(convoCall[1]).toEqual(['acct-1', null, 'ct-1']);
  });

  it('returns 404 for app records when contact is not owned', async () => {
    const queryMock = vi.fn(async () => ({ rows: [] }));
    const app = await contactsApp(queryMock);
    injectAuth();
    const res = await request(app).get('/api/contacts/ct-missing/integration-events');
    expect(res.status).toBe(404);
  });
});

describe('macrosRouter', () => {
  it('lists and creates macros', async () => {
    const queryMock = vi.fn(async () => ({ rows: [{ id: 'm-1', name: 'Refund', replyBody: 'Sorry!', actions: [] }] }));
    const app = await macrosApp(queryMock);
    injectAuth();
    expect((await request(app).get('/api/macros')).status).toBe(200);
    const created = await request(app).post('/api/macros').send({ name: 'Refund', replyBody: 'Sorry!', actions: [] });
    expect(created.status).toBe(201);
  });

  it('requires conversationId to run', async () => {
    const queryMock = vi.fn(async () => ({ rows: [] }));
    const app = await macrosApp(queryMock);
    injectAuth();
    const res = await request(app).post('/api/macros/m-1/run').send({});
    expect(res.status).toBe(422);
  });
});
