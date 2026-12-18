import { describe, it, expect, vi, beforeEach } from 'vitest';
import express, { Express } from 'express';
import request from 'supertest';

vi.mock('../middleware/auth', () => ({
  authMiddleware: () => (req: Record<string, unknown>, _res: unknown, next: () => void) => {
    req.auth = {
      userId: 'user-1', userEmail: 'jordan@example.com', accountId: 'acct-1', accountName: 'Acme',
      workspaceId: 'ws-1', role: 'workspace_admin', plan: { tier: 'business', status: 'active', level: 2 },
    };
    (req as any).db = undefined;
    next();
  },
}));
vi.mock('../config/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() } }));
vi.mock('../services/aiProvider', () => ({ resolveOpenAiKey: vi.fn(async () => '') }));

async function richApp(queryMock: ReturnType<typeof vi.fn>): Promise<Express> {
  const { outreachRouter } = await import('./outreach');
  const app = express();
  app.use(express.json());
  app.locals.pg = { query: queryMock };
  app.use('/api/outreach', outreachRouter);
  return app;
}

const lead = {
  id: '11111111-1111-4111-8111-111111111111', campaign_id: '22222222-2222-4222-8222-222222222222',
  account_id: 'acct-1', workspace_id: 'ws-1', contact_id: 'ct-1', conversation_id: null,
  company_name: 'Harbor Physio', domain: 'harborphysio.com', website_url: 'https://harborphysio.com',
  contact_name: 'Maya Chen', contact_title: 'Owner', contact_email: 'maya@harborphysio.com', location: 'Westfield',
  industry: 'Physio', source: 'import', source_ref: null, status: 'qualified', score: 80, fit_reasons: ['site live'],
  research: { title: 'Harbor Physio' }, research_error: null, is_hot: false, approved_at: null, approved_by: null,
  replied_at: null, last_reply_at: null, last_activity_at: new Date().toISOString(), created_by: 'user-1',
  created_at: new Date().toISOString(), updated_at: new Date().toISOString(), campaign_name: 'Harbor campaign', campaign_channel_id: null,
};

describe('outreach routes', () => {
  beforeEach(() => vi.clearAllMocks());

  it('GET /overview returns metrics, campaigns, activity, replies, mailbox and AI mode', async () => {
    const queryMock = vi.fn(async (sql: string) => {
      if (sql.includes('COUNT(*)::int AS total_leads')) return { rows: [{ total_leads: 12, needs_review: 2, qualified: 5, approved: 1, contacted: 2, replies: 1, hot: 1, rejected: 1, unsubscribed: 0, found_today: 3, pending_research: 0 }] };
      if (sql.includes("COUNT(*) FILTER (WHERE d.status = 'sent')::int AS sent_total")) return { rows: [{ sent_total: 4, sent_today: 1, sent_7d: 4, sent_30d: 4 }] };
      if (sql.includes('FROM outreach_campaigns c LEFT JOIN channels')) return { rows: [{ id: 'camp-1', name: 'Harbor campaign', lead_count: 4, pending_count: 0 }] };
      if (sql.includes('FROM outreach_activities a')) return { rows: [{ id: 'a1', type: 'lead.qualified', detail: 'Qualified Harbor Physio', created_at: new Date().toISOString() }] };
      if (sql.includes('SELECT id, company_name, contact_name, contact_email, is_hot')) return { rows: [{ id: lead.id, company_name: 'Harbor Physio', is_hot: true, conversation_id: 'conv-1', status: 'replied' }] };
      if (sql.includes("platform = 'email' AND is_active = true")) return { rows: [{ id: 'ch-1', name: 'hello@acme.com', connection_status: 'connected', is_active: true }] };
      return { rows: [] };
    });
    const app = await richApp(queryMock);
    const res = await request(app).get('/api/outreach/overview');
    expect(res.status).toBe(200);
    expect(res.body.metrics).toMatchObject({ total_leads: 12, needs_review: 2, sent_total: 4, hot: 1 });
    expect(res.body.campaigns).toHaveLength(1);
    expect(res.body.recent_activity).toHaveLength(1);
    expect(res.body.recent_replies[0].conversation_id).toBe('conv-1');
    expect(res.body.mailboxes).toEqual([{ id: 'ch-1', name: 'hello@acme.com', connected: true }]);
    expect(res.body.ai_configured).toBe(false);
  });

  it('POST /import normalizes domains/emails, dedupes, creates campaign + leads', async () => {
    const insertedLeads: string[] = [];
    const queryMock = vi.fn(async (sql: string, params: unknown[] = []) => {
      if (sql.includes('SELECT lower(contact_email) AS email')) return { rows: [] };
      if (sql.includes('INSERT INTO outreach_campaigns')) return { rows: [{ id: 'camp-new', name: params[2], status: 'active' }] };
      if (sql.includes('INSERT INTO outreach_leads')) {
        insertedLeads.push(String(params[3]));
        return { rows: [{ id: `lead-${insertedLeads.length}`, company_name: params[3], domain: params[4], contact_email: params[8], status: 'new' }] };
      }
      if (sql.includes('INSERT INTO outreach_activities')) return { rows: [] };
      return { rows: [] };
    });
    const app = await richApp(queryMock);
    const res = await request(app).post('/api/outreach/import').send({
      campaignName: 'Dental groups',
      rows: [
        { domain: 'https://www.harborphysio.com', name: 'Maya Chen', title: 'Owner', email: 'MAYA@harborphysio.com', location: 'Westfield', industry: 'Physio' },
        { domain: 'harborphysio.com', name: 'Duplicate' },
        { domain: 'brightsmile.co', name: 'Grace Kim', email: 'grace@brightsmile.co' },
        { domain: 'brightsmile.co', name: 'Second contact same company', email: 'owner@brightsmile.co' },
        { name: 'No signal' },
      ],
    });
    expect(res.status).toBe(201);
    expect(res.body.imported).toBe(3);
    expect(res.body.skipped).toBe(1);
    expect(insertedLeads).toEqual(['Harborphysio', 'Brightsmile', 'Brightsmile']);
    const leadInsert = queryMock.mock.calls.find((c) => String(c[0]).includes('INSERT INTO outreach_leads'));
    expect(leadInsert?.[1]).toContain('maya@harborphysio.com');
    expect(leadInsert?.[1]).toContain('https://www.harborphysio.com/');
  });

  it('GET /leads supports status/campaign/search filters', async () => {
    const queryMock = vi.fn(async () => ({ rows: [{ ...lead, draft_count: 3, sent_count: 0, next_send_step: null }] }));
    const app = await richApp(queryMock);
    const res = await request(app).get('/api/outreach/leads?status=needs_review&campaign_id=22222222-2222-4222-8222-222222222222&search=harbor');
    expect(res.status).toBe(200);
    expect(res.body.leads).toHaveLength(1);
    const params = queryMock.mock.calls[0][1] as unknown[];
    expect(params).toEqual(['acct-1', 'ws-1', 'qualified', '22222222-2222-4222-8222-222222222222', '%harbor%']);
  });

  it('POST /leads/:id/approve approves the lead and its drafts', async () => {
    const queryMock = vi.fn(async (sql: string) => {
      if (sql.includes('SELECT * FROM outreach_leads WHERE id')) return { rows: [lead] };
      if (sql.includes('SELECT COUNT(*)::int AS count FROM outreach_drafts')) return { rows: [{ count: 3 }] };
      if (sql.includes("UPDATE outreach_leads SET status = 'approved'")) return { rows: [{ ...lead, status: 'approved' }] };
      if (sql.includes("UPDATE outreach_drafts SET status = 'approved'")) return { rows: [{ id: 'd1', step: 1, status: 'approved' }] };
      if (sql.includes('SELECT * FROM outreach_drafts WHERE lead_id')) return { rows: [{ id: 'd1', step: 1, status: 'approved' }, { id: 'd2', step: 2, status: 'approved' }, { id: 'd3', step: 3, status: 'approved' }] };
      return { rows: [] };
    });
    const app = await richApp(queryMock);
    const res = await request(app).post(`/api/outreach/leads/${lead.id}/approve`);
    expect(res.status).toBe(200);
    expect(res.body.lead.status).toBe('approved');
    expect(res.body.drafts).toHaveLength(3);
    expect(queryMock.mock.calls.some((c) => String(c[0]).includes("type, detail"))).toBe(true);
  });

  it('POST /leads/:id/send maps missing mailbox to 422', async () => {
    const queryMock = vi.fn(async (sql: string) => {
      if (sql.includes('FROM outreach_leads l JOIN outreach_campaigns c')) return { rows: [{ ...lead, status: 'approved' }] };
      if (sql.includes("FROM outreach_drafts WHERE") && sql.includes("status = 'approved'")) return { rows: [{ id: 'd1', lead_id: lead.id, step: 1, subject: 'Hi', body: 'Body', status: 'approved' }] };
      if (sql.includes('FROM channels')) return { rows: [] };
      return { rows: [] };
    });
    const app = await richApp(queryMock);
    const res = await request(app).post(`/api/outreach/leads/${lead.id}/send`).send({});
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('OUTREACH_MAILBOX_REQUIRED');
  });
});
