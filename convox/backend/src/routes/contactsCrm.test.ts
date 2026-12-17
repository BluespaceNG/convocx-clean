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

function injectAuth() {
  mockAuthMiddleware.mockImplementation((req: any, _res: any, next: any) => {
    req.auth = {
      userId: 'user-1', userEmail: 'a@b.co', accountId: 'acct-1',
      accountName: 'Test', workspaceId: 'ws-1', role: 'workspace_admin',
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

describe('contacts CRM lifecycle, ownership, bulk & timeline', () => {
  beforeEach(() => vi.clearAllMocks());

  it('filters contacts by lifecycle stage, owner and search', async () => {
    const queryMock = vi.fn(async () => ({
      rows: [
        { id: 'ct-1', name: 'Ada Lovelace', email: 'ada@example.com', phone: null, company: 'Engines', lifecycle_stage: 'customer', owner_id: 'user-1', owner_name: 'Agent One', conversations: 2, channels: [], identities: 1 },
        { id: 'ct-2', name: 'Grace Hopper', email: 'grace@example.com', phone: null, company: 'Navy', lifecycle_stage: 'lead', owner_id: null, owner_name: null, conversations: 0, channels: [], identities: 1 },
      ],
    }));
    const app = await contactsApp(queryMock);
    injectAuth();
    const res = await request(app).get('/api/contacts?lifecycle_stage=customer&owner_id=me&search=ada');
    expect(res.status).toBe(200);
    expect(res.body.contacts).toHaveLength(1);
    expect(res.body.contacts[0].id).toBe('ct-1');
    const sql = String(queryMock.mock.calls[0][0]);
    expect(sql).toContain('ct.lifecycle_stage');
    expect(sql).toContain('LEFT JOIN users u ON u.id = ct.owner_id');

    const unassigned = await request(app).get('/api/contacts?owner_id=unassigned');
    expect(unassigned.body.contacts.map((c: { id: string }) => c.id)).toEqual(['ct-2']);
  });

  it('patches lifecycleStage, ownerId and leadSource columns', async () => {
    const queryMock = vi.fn(async () => ({ rows: [{ id: 'ct-1', name: 'Ada', lifecycle_stage: 'qualified', owner_id: 'user-2', lead_source: 'Referral' }] }));
    const app = await contactsApp(queryMock);
    injectAuth();
    const res = await request(app).patch('/api/contacts/ct-1').send({
      lifecycleStage: 'qualified', ownerId: '33333333-3333-4333-8333-333333333333', leadSource: 'Referral',
    });
    expect(res.status).toBe(200);
    expect(res.body.contact.lifecycle_stage).toBe('qualified');
    const [sql, params] = queryMock.mock.calls[0] as unknown as [string, unknown[]];
    expect(sql).toContain('lifecycle_stage = $4');
    expect(sql).toContain('owner_id = $5::uuid');
    expect(sql).toContain('lead_source = $6');
    expect(params.slice(3, 6)).toEqual(['qualified', '33333333-3333-4333-8333-333333333333', 'Referral']);
  });

  it('bulk updates lifecycle/owner/source and bulk deletes contacts', async () => {
    const updateMock = vi.fn(async () => ({ rows: [{ id: 'ct-1', name: 'Ada' }, { id: 'ct-2', name: 'Grace' }] }));
    const app = await contactsApp(updateMock);
    injectAuth();
    const res = await request(app).post('/api/contacts/bulk').send({
      contactIds: ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'], lifecycleStage: 'customer', ownerId: '33333333-3333-4333-8333-333333333333', leadSource: 'Event',
    });
    expect(res.status).toBe(200);
    expect(res.body.updated).toBe(2);
    const [sql, params] = updateMock.mock.calls[0] as unknown as [string, unknown[]];
    expect(sql).toContain('lifecycle_stage = COALESCE($4::text, lifecycle_stage)');
    expect(params[4]).toBe(true);
    expect(params[5]).toBe('33333333-3333-4333-8333-333333333333');

    const deleteMock = vi.fn(async () => ({ rowCount: 2 }));
    const deleteApp = await contactsApp(deleteMock);
    injectAuth();
    const del = await request(deleteApp).post('/api/contacts/bulk').send({ contactIds: ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'], action: 'delete' });
    expect(del.status).toBe(200);
    expect(del.body.deleted).toBe(2);

    const emptyMock = vi.fn();
    const emptyApp = await contactsApp(emptyMock);
    injectAuth();
    const bad = await request(emptyApp).post('/api/contacts/bulk').send({ contactIds: ['11111111-1111-4111-8111-111111111111'] });
    expect(bad.status).toBe(422);
    expect(emptyMock).not.toHaveBeenCalled();
  });

  it('returns a sorted unified timeline of notes, tasks, conversations and app records', async () => {
    const queryMock = vi.fn(async (sql: string) => {
      if (sql.includes('SELECT id FROM contacts')) return { rows: [{ id: 'ct-1' }] };
      if (sql.includes('FROM contact_notes')) return { rows: [{ id: 'n-1', body: 'VIP customer', author_id: 'user-1', created_at: '2026-12-15T09:00:00Z' }] };
      if (sql.includes('FROM crm_tasks t')) return { rows: [{ id: 't-1', title: 'Send quote', notes: null, due_at: '2026-12-20T10:00:00Z', status: 'open', priority: 'high', assigned_to: 'user-1', assigned_to_name: 'Agent One', created_at: '2026-12-16T09:00:00Z', completed_at: null }] };
      if (sql.includes('FROM conversations c')) return { rows: [{ id: 'c-1', subject: 'Order issue', channel_name: 'Email', channel_platform: 'email', last_message_at: '2026-12-17T10:00:00Z', created_at: '2026-12-17T09:00:00Z', status: 'open' }] };
      if (sql.includes('FROM integration_events')) return { rows: [{ id: 'e-1', provider: 'paystack', event_type: 'charge.success', payload: JSON.stringify({ event: 'charge.success', data: { reference: 'ref_1', status: 'success', amount: 50000, currency: 'NGN' } }), created_at: '2026-12-14T09:00:00Z' }] };
      return { rows: [] };
    });
    const app = await contactsApp(queryMock);
    injectAuth();
    const res = await request(app).get('/api/contacts/ct-1/timeline?limit=10');
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(4);
    expect(res.body.events.map((e: { type: string }) => e.type)).toEqual(['conversation', 'task', 'note', 'app']);
    expect(res.body.events[0]).toMatchObject({ title: 'Order issue', meta: { conversationId: 'c-1' } });
    expect(res.body.events[3].title).toBe('Paystack payment — success');
  });
});
