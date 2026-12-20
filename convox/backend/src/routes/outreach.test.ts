import { describe, it, expect, vi, beforeEach } from 'vitest';
import express, { Express } from 'express';
import request from 'supertest';

vi.mock('../middleware/auth', () => ({
  authMiddleware: () => (req: Record<string, unknown>, _res: unknown, next: () => void) => {
    const headers = (req.headers ?? {}) as Record<string, string | string[] | undefined>;
    const role = typeof headers['x-test-role'] === 'string' ? headers['x-test-role'] : 'workspace_admin';
    const permissions = typeof headers['x-test-permissions'] === 'string'
      ? headers['x-test-permissions'].split(',').map((v) => v.trim()).filter(Boolean)
      : [];
    req.auth = {
      userId: '11111111-1111-4111-8111-111111111111', userEmail: 'jordan@example.com', accountId: 'acct-1', accountName: 'Acme',
      workspaceId: 'ws-1', role, permissions, isSuperAdmin: role.startsWith('super_admin'),
      plan: { tier: 'business', status: 'active', level: 2 },
    };
    (req as any).db = undefined;
    next();
  },
}));
vi.mock('../config/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() } }));
vi.mock('../utils/crypto', () => ({
  encrypt: (s: string) => `enc:${Buffer.from(s).toString('base64')}`,
  decrypt: (s: string) => Buffer.from(String(s).slice(4), 'base64').toString('utf8'),
  isEncrypted: () => true,
  encryptCredentials: (c: unknown) => c,
  decryptCredentials: (c: unknown) => c,
}));
vi.mock('../services/aiProvider', () => ({ resolveOpenAiKey: vi.fn(async () => '') }));
import { clearPlanLimitsCacheForTests } from '../services/planLimits';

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
  research: { title: 'Harbor Physio' }, research_error: null, is_hot: false, email_status: 'valid', approved_at: null, approved_by: null,
  replied_at: null, last_reply_at: null, last_activity_at: new Date().toISOString(), created_by: 'user-1',
  created_at: new Date().toISOString(), updated_at: new Date().toISOString(), campaign_name: 'Harbor campaign', campaign_channel_id: null,
};

describe('outreach routes', () => {
  beforeEach(() => { vi.clearAllMocks(); clearPlanLimitsCacheForTests(); });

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
    const leadCall = queryMock.mock.calls.find((c) => String(c[0]).includes('FROM outreach_leads l JOIN outreach_campaigns c'));
    const params = leadCall?.[1] as unknown[];
    expect(params).toEqual(['acct-1', 'ws-1', 'qualified', '22222222-2222-4222-8222-222222222222', '%harbor%']);
  });

  it('POST /leads/:id/linkedin-touch logs the touch and creates an optional follow-up task', async () => {
    const queryMock = vi.fn(async (sql: string, params: unknown[] = []) => {
      if (sql.includes('SELECT id, campaign_id, contact_id, owner_id')) {
        return { rows: [{ id: lead.id, campaign_id: lead.campaign_id, contact_id: lead.contact_id, owner_id: 'user-1', company_name: lead.company_name, contact_name: 'Maya Chen' }] };
      }
      if (sql.includes('INSERT INTO crm_tasks')) return { rows: [{ id: 'task-li-1', due_at: params[5], title: params[3] }] };
      if (sql.includes('INSERT INTO outreach_activities')) return { rows: [{ id: 'act-li-1', type: 'linkedin.touched', detail: params[5], metadata: JSON.parse(String(params[6])) }] };
      return { rows: [] };
    });
    const app = await richApp(queryMock);
    const future = new Date(Date.now() + 2 * 86_400_000).toISOString();
    const res = await request(app).post(`/api/outreach/leads/${lead.id}/linkedin-touch`).send({
      note: 'Sent connection request with a short note', method: 'connection', followUpAt: future,
    });
    expect(res.status).toBe(201);
    expect(res.body.activity.type).toBe('linkedin.touched');
    expect(res.body.activity.metadata.followUpAt).toBe(future);
    expect(res.body.task.id).toBe('task-li-1');
    expect(String(queryMock.mock.calls.find((c) => String(c[0]).includes('INSERT INTO outreach_activities'))?.[1]?.[5])).toContain('LinkedIn connection logged');
    const invalid = await request(app).post(`/api/outreach/leads/${lead.id}/linkedin-touch`).send({ followUpAt: 'not-a-date' });
    expect(invalid.status).toBe(422);
    const empty = await request(app).post(`/api/outreach/leads/${lead.id}/linkedin-touch`).send({});
    expect(empty.status).toBe(422);
  });

  it('POST /leads/:id/verify-email stores a verification status', async () => {
    const queryMock = vi.fn(async (sql: string, params: unknown[] = []) => {
      if (sql.includes('SELECT id, contact_email FROM outreach_leads')) return { rows: [{ id: lead.id, contact_email: 'not-an-email' }] };
      if (sql.includes('UPDATE outreach_leads')) return { rows: [{ ...lead, contact_email: 'not-an-email', email_status: params[1], email_status_note: params[2] }] };
      return { rows: [] };
    });
    const app = await richApp(queryMock);
    const res = await request(app).post(`/api/outreach/leads/${lead.id}/verify-email`).send({});
    expect(res.status).toBe(200);
    expect(res.body.verification.status).toBe('invalid');
    expect(res.body.lead.email_status).toBe('invalid');
  });

  it('GET/PUT /discover/providers lets a workspace admin save encrypted provider keys', async () => {
    const savedSettings = new Map<string, unknown>();
    const queryMock = vi.fn(async (sql: string, params: unknown[] = []) => {
      if (sql.includes('FROM workspace_settings WHERE workspace_id')) {
        const v = savedSettings.get(String(params[1]));
        return { rows: v === undefined ? [] : [{ value: v }] };
      }
      if (sql.includes('INSERT INTO workspace_settings')) { savedSettings.set(String(params[1]), JSON.parse(String(params[2]))); return { rows: [] }; }
      if (sql.includes('INSERT INTO outreach_activities')) return { rows: [] };
      return { rows: [] };
    });
    const app = await richApp(queryMock);
    const list = await request(app).get('/api/outreach/discover/providers');
    expect(list.status).toBe(200);
    expect(list.body.providers.map((p: { key: string }) => p.key)).toEqual(['osm', 'google_places', 'foursquare', 'apollo', 'brave_search', 'companies_house']);
    const save = await request(app).put('/api/outreach/discover/providers').send({
      providers: { foursquare: { apiKey: 'foursquare-secret-key-1234', enabled: true } },
    });
    expect(save.status).toBe(200);
    const foursquare = save.body.providers.find((p: { key: string }) => p.key === 'foursquare');
    expect(foursquare).toMatchObject({ configured: true, workspaceConfigured: true, workspaceEnabled: true, source: 'workspace', keyHint: '1234' });
    const stored = String(queryMock.mock.calls.find((c) => String(c[0]).includes('INSERT INTO workspace_settings'))?.[1]?.[2]);
    expect(stored).toContain('apiKeyEnc');
    expect(stored).not.toContain('foursquare-secret-key-1234');
  });

  it('blocks server-managed discovery fallback on plans without managed_discovery', async () => {
    const oldKey = process.env.FOURSQUARE_API_KEY;
    process.env.FOURSQUARE_API_KEY = 'server-foursquare-key-1234';
    const { clearPlanLimitsCacheForTests } = await import('../services/planLimits');
    clearPlanLimitsCacheForTests();
    const queryMock = vi.fn(async (sql: string, params: unknown[] = []) => {
      if (sql.includes('FROM workspace_settings WHERE workspace_id')) return { rows: [] };
      if (sql.includes('FROM platform_settings WHERE key')) return { rows: [] };
      if (sql.includes('FROM accounts WHERE id')) return { rows: [{ plan: 'starter', limits_override: null }] };
      if (sql.includes('FROM enterprise_plans WHERE tier')) {
        const tier = String(params[0] ?? '');
        return { rows: [{ limits: { features: tier === 'starter' ? ['unified_inbox'] : ['unified_inbox', 'campaigns', 'managed_discovery'], discoverySearches: 0 } }] };
      }
      if (sql.includes('FROM discovery_usage')) return { rows: [{ count: 0 }] };
      return { rows: [] };
    });
    try {
      const app = await richApp(queryMock);
      const res = await request(app).post('/api/outreach/discover').send({ query: 'bank', location: 'Lagos', provider: 'foursquare' });
      expect(res.status).toBe(402);
      expect(res.body.code).toBe('MANAGED_DISCOVERY_NOT_INCLUDED');
    } finally {
      clearPlanLimitsCacheForTests();
      if (oldKey === undefined) delete process.env.FOURSQUARE_API_KEY; else process.env.FOURSQUARE_API_KEY = oldKey;
    }
  });

  it('validates discovery input and requires Listclean for bulk cleaning', async () => {
    const queryMock = vi.fn(async (sql: string) => {
      if (sql.includes('FROM workspace_settings WHERE workspace_id')) return { rows: [] };
      return { rows: [] };
    });
    const app = await richApp(queryMock);
    const badDiscover = await request(app).post('/api/outreach/discover').send({ query: 'a', location: '' });
    expect(badDiscover.status).toBe(422);
    const clean = await request(app).post('/api/outreach/providers/listclean/clean-leads').send({ limit: 10 });
    expect(clean.status).toBe(422);
    expect(clean.body.code).toBe('ENRICHMENT_NOT_CONFIGURED');
  });

  it('POST /leads/:id/verify-mailbox requires a configured Hunter.io provider', async () => {
    const queryMock = vi.fn(async (sql: string) => {
      if (sql.includes('SELECT id, campaign_id, contact_email FROM outreach_leads')) return { rows: [{ id: lead.id, campaign_id: lead.campaign_id, contact_email: 'maya@harborphysio.com' }] };
      if (sql.includes('FROM workspace_settings WHERE workspace_id')) return { rows: [] };
      return { rows: [] };
    });
    const app = await richApp(queryMock);
    const res = await request(app).post(`/api/outreach/leads/${lead.id}/verify-mailbox`).send({});
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('ENRICHMENT_NOT_CONFIGURED');
  });

  it('POST /leads/:id/approve requires a business email first', async () => {
    const queryMock = vi.fn(async (sql: string) => {
      if (sql.includes('SELECT * FROM outreach_leads WHERE id')) return { rows: [{ ...lead, contact_email: null }] };
      return { rows: [] };
    });
    const app = await richApp(queryMock);
    const res = await request(app).post(`/api/outreach/leads/${lead.id}/approve`);
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('OUTREACH_EMAIL_REQUIRED');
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

  it('GET/PUT /playbook loads and saves normalized skills', async () => {
    let saved: Record<string, unknown> | null = null;
    const queryMock = vi.fn(async (sql: string, params: unknown[] = []) => {
      if (sql.includes('FROM workspace_settings')) return { rows: [{ value: { offer: 'Old offer', dailySendLimit: 30 } }] };
      if (sql.includes('INSERT INTO workspace_settings')) {
        saved = JSON.parse(String(params[2]));
        return { rows: [] };
      }
      return { rows: [] };
    });
    const app = await richApp(queryMock);
    const getRes = await request(app).get('/api/outreach/playbook');
    expect(getRes.status).toBe(200);
    expect(getRes.body.playbook.offer).toBe('Old offer');
    const putRes = await request(app).put('/api/outreach/playbook').send({
      offer: 'New front-desk offer', proofPoints: '3x faster replies', tone: 'Direct',
      bannedClaims: 'guaranteed results', dailySendLimit: 75, aiMode: 'templates',
    });
    expect(putRes.status).toBe(200);
    expect(putRes.body.playbook).toMatchObject({
      offer: 'New front-desk offer', proofPoints: '3x faster replies', tone: 'Direct',
      bannedClaims: 'guaranteed results', dailySendLimit: 75, aiMode: 'templates',
    });
    expect(saved).toMatchObject({ offer: 'New front-desk offer', dailySendLimit: 75 });
    expect(queryMock.mock.calls.some((c) => String(c[0]).includes('playbook.updated'))).toBe(true);
  });

  it('supports the suppression / do-not-contact list', async () => {
    const row = { id: '33333333-3333-4333-8333-333333333333', email: 'maya@example.com', domain: null, reason: 'requested', source: 'growth_ui' };
    const queryMock = vi.fn(async (sql: string) => {
      if (sql.includes('INSERT INTO outreach_suppressions')) return { rows: [row] };
      if (sql.includes('DELETE FROM outreach_suppressions')) return { rows: [{ id: row.id }] };
      if (sql.includes('SELECT * FROM outreach_suppressions')) return { rows: [row] };
      return { rows: [] };
    });
    const app = await richApp(queryMock);
    const listRes = await request(app).get('/api/outreach/suppressions');
    expect(listRes.status).toBe(200);
    expect(listRes.body.suppressions).toHaveLength(1);
    const addRes = await request(app).post('/api/outreach/suppressions').send({ email: 'Maya@Example.com', reason: 'requested' });
    expect(addRes.status).toBe(201);
    expect(addRes.body.suppression.email).toBe('maya@example.com');
    const addCall = queryMock.mock.calls.find((c) => String(c[0]).includes('INSERT INTO outreach_suppressions'));
    expect(addCall?.[1]).toEqual(expect.arrayContaining(['acct-1', 'ws-1', 'maya@example.com']));
    const delRes = await request(app).delete(`/api/outreach/suppressions/${row.id}`);
    expect(delRes.status).toBe(200);
    expect(delRes.body.deleted).toBe(true);
    const bad = await request(app).post('/api/outreach/suppressions').send({ email: 'not-an-email' });
    expect(bad.status).toBe(422);
  });

  it('GET /insights returns learning, AI usage and safety metrics', async () => {
    const queryMock = vi.fn(async (sql: string) => {
      if (sql.includes('FROM workspace_settings')) return { rows: [{ value: { dailySendLimit: 40 } }] };
      if (sql.includes('AS total_leads')) return { rows: [{ total_leads: 8, qualified: 5, approved: 4, contacted: 4, replied: 2, hot: 1, unsubscribed: 1, rejected: 1 }] };
      if (sql.includes('COALESCE(SUM(COALESCE(d.edit_count, 0)), 0)')) return { rows: [{ total: 9, sent: 4, approved: 2, edited: 2, total_edits: 3 }] };
      if (sql.includes('WITH first_sent AS')) return { rows: [{ step: 1, leads_contacted: 4, replied: 2, hot: 1, unsubscribed: 1 }] };
      if (sql.includes("AND l.status = 'replied'")) return { rows: [{ id: lead.id, company_name: 'Harbor Physio', contact_name: 'Maya Chen', is_hot: true, last_reply_at: null, first_subject: 'Quick idea' }] };
      if (sql.includes("feature = 'outreach_agent'")) return { rows: [{ calls: 3, token_calls: 1, fallback_calls: 2, error_calls: 0, prompt_tokens: 900, completion_tokens: 400, total_tokens: 1300, credits_used: 1 }] };
      if (sql.includes('FROM ai_credit_usage')) return { rows: [{ credits_used: 1 }] };
      if (sql.includes('FROM outreach_suppressions')) return { rows: [{ count: 1 }] };
      if (sql.includes("INTERVAL '24 hours'")) return { rows: [{ count: 2 }] };
      return { rows: [] };
    });
    const app = await richApp(queryMock);
    const res = await request(app).get('/api/outreach/insights');
    expect(res.status).toBe(200);
    expect(res.body.pipeline).toMatchObject({ contacted: 4, replied: 2, reply_rate: 0.5 });
    expect(res.body.drafts).toMatchObject({ edited: 2, total_edits: 3 });
    expect(res.body.ai).toMatchObject({ calls: 3, total_tokens: 1300 });
    expect(res.body.safety).toEqual({ suppressed: 1, sent_last_24h: 2, daily_send_limit: 40 });
  });

  it('PATCH /campaigns/:id saves timezone, send window, days and auto follow-ups', async () => {
    const camp = {
      id: 'camp-1', name: 'Dental groups', timezone: 'UTC', send_window_start: '09:00',
      send_window_end: '17:00', send_days: [1, 2, 3, 4, 5], follow_up_delay_days: 3, auto_followups: false,
    };
    const queryMock = vi.fn(async (sql: string, params: unknown[] = []) => {
      if (sql.includes('SELECT * FROM outreach_campaigns')) return { rows: [camp] };
      if (sql.includes('UPDATE outreach_campaigns SET')) {
        return { rows: [{ ...camp, timezone: params[1], send_window_start: params[2], send_window_end: params[3], send_days: params[4], follow_up_delay_days: params[5], auto_followups: params[6] }] };
      }
      return { rows: [] };
    });
    const app = await richApp(queryMock);
    const res = await request(app).patch('/api/outreach/campaigns/camp-1').send({
      timezone: 'Africa/Lagos', sendWindowStart: '08:00', sendWindowEnd: '16:00',
      sendDays: [1, 2, 3, 4], followUpDelayDays: 2, autoFollowups: true,
    });
    expect(res.status).toBe(200);
    expect(res.body.campaign).toMatchObject({ timezone: 'Africa/Lagos', send_window_start: '08:00', send_window_end: '16:00', send_days: [1, 2, 3, 4], follow_up_delay_days: 2, auto_followups: true });
    expect(queryMock.mock.calls.some((c) => String(c[0]).includes('campaign.schedule_updated'))).toBe(true);
    const badTz = await request(app).patch('/api/outreach/campaigns/camp-1').send({ timezone: 'Mars/Olympus' });
    expect(badTz.status).toBe(422);
    expect(badTz.body.code).toBe('OUTREACH_INVALID_TIMEZONE');
    const badWindow = await request(app).patch('/api/outreach/campaigns/camp-1').send({ sendWindowStart: '17:00', sendWindowEnd: '09:00' });
    expect(badWindow.status).toBe(422);
    expect(badWindow.body.code).toBe('OUTREACH_INVALID_WINDOW');
  });

  it('POST /campaigns/:id/ab-winner applies the leading variant after enough sends', async () => {
    const camp = { id: 'camp-1', name: 'Dental', timezone: 'UTC', send_window_start: '09:00', send_window_end: '17:00', send_days: [1, 2, 3, 4, 5], follow_up_delay_days: 3, auto_followups: false, ab_test_enabled: true, ab_subject_b: 'Alt subject', ab_body_b: null, ab_split_percent: 50, ab_winner: null };
    const queryMock = vi.fn(async (sql: string, params: unknown[] = []) => {
      if (sql.includes('SELECT * FROM outreach_campaigns')) return { rows: [camp] };
      if (sql.includes('l.ab_variant AS variant') && sql.includes('COUNT(*) FILTER')) {
        return { rows: [
          { variant: 'A', leads: 12, sent: 12, replied: 4, hot: 1, bounced: 0 },
          { variant: 'B', leads: 12, sent: 12, replied: 2, hot: 0, bounced: 1 },
        ] };
      }
      if (sql.includes('UPDATE outreach_campaigns SET ab_winner')) return { rows: [{ ...camp, ab_winner: params[1] }] };
      if (sql.includes('SELECT id, ab_variant FROM outreach_leads')) return { rows: [] };
      return { rows: [] };
    });
    const app = await richApp(queryMock);
    const res = await request(app).post('/api/outreach/campaigns/camp-1/ab-winner').send({});
    expect(res.status).toBe(200);
    expect(res.body.winner).toBe('A');
    expect(res.body.campaign.ab_winner).toBe('A');
    expect(queryMock.mock.calls.some((c) => String(c[0]).includes('campaign.ab_winner_applied'))).toBe(true);
    // Insufficient sample -> 422
    const noSample = vi.fn(async (sql: string) => {
      if (sql.includes('SELECT * FROM outreach_campaigns')) return { rows: [camp] };
      if (sql.includes('l.ab_variant AS variant')) return { rows: [{ variant: 'A', leads: 3, sent: 3, replied: 1, hot: 0, bounced: 0 }] };
      return { rows: [] };
    });
    const app2 = await richApp(noSample);
    const small = await request(app2).post('/api/outreach/campaigns/camp-1/ab-winner').send({});
    expect(small.status).toBe(422);
    expect(small.body.code).toBe('AB_WINNER_SAMPLE_TOO_SMALL');
  });

  it('PATCH /campaigns/:id saves A/B subject test config and requires variant B subject', async () => {
    const camp = { id: 'camp-1', name: 'Dental', timezone: 'UTC', send_window_start: '09:00', send_window_end: '17:00', send_days: [1, 2, 3, 4, 5], follow_up_delay_days: 3, auto_followups: false, ab_test_enabled: false, ab_subject_b: null, ab_split_percent: 50 };
    const queryMock = vi.fn(async (sql: string) => {
      if (sql.includes('SELECT * FROM outreach_campaigns')) return { rows: [camp] };
      if (sql.includes('UPDATE outreach_campaigns SET')) return { rows: [{ ...camp, ab_test_enabled: true, ab_subject_b: 'Alt subject', ab_split_percent: 40 }] };
      if (sql.includes('SELECT id, ab_variant FROM outreach_leads')) return { rows: [] };
      return { rows: [] };
    });
    const app = await richApp(queryMock);
    const missing = await request(app).patch('/api/outreach/campaigns/camp-1').send({ abTestEnabled: true });
    expect(missing.status).toBe(422);
    expect(missing.body.code).toBe('OUTREACH_AB_SUBJECT_REQUIRED');
    const saved = await request(app).patch('/api/outreach/campaigns/camp-1').send({ abTestEnabled: true, abSubjectB: 'Alt subject', abSplitPercent: 40 });
    expect(saved.status).toBe(200);
    const update = queryMock.mock.calls.find((c) => String(c[0]).includes('UPDATE outreach_campaigns SET'));
    expect(update?.[1]).toEqual(expect.arrayContaining([true, 'Alt subject', 40]));
    expect(queryMock.mock.calls.some((c) => String(c[0]).includes('SET subject = CASE'))).toBe(true);
  });

  it('GET/PUT /campaigns/:id/mailboxes lists and saves rotation/warm-up mailboxes', async () => {
    const campId = '66666666-6666-4666-8666-666666666666';
    const chId = '77777777-7777-4777-8777-777777777777';
    const queryMock = vi.fn(async (sql: string) => {
      if (sql.includes('SELECT id FROM outreach_campaigns')) return { rows: [{ id: campId }] };
      if (sql.includes('SELECT id, name FROM outreach_campaigns')) return { rows: [{ id: campId, name: 'Dental' }] };
      if (sql.includes('FROM channels') && sql.includes('id = ANY')) return { rows: [{ id: chId }] };
      if (sql.includes('INSERT INTO outreach_campaign_mailboxes')) return { rows: [] };
      if (sql.includes('DELETE FROM outreach_campaign_mailboxes')) return { rows: [] };
      if (sql.includes('UPDATE outreach_campaigns SET channel_id')) return { rows: [] };
      if (sql.includes('SELECT ch.id AS channel_id')) {
        return { rows: [{ channel_id: chId, name: 'hello@acme.com', mailbox_id: 'm1', enabled: true, warmup_enabled: true, warmup_started_at: '2026-12-19T00:00:00Z', warmup_start_limit: 5, warmup_step: 5, warmup_max: 30, legacy_channel_id: chId, sent_last_24h: 2, last_sent_at: null }] };
      }
      return { rows: [] };
    });
    const app = await richApp(queryMock);
    const list = await request(app).get(`/api/outreach/campaigns/${campId}/mailboxes`);
    expect(list.status).toBe(200);
    expect(list.body.mailboxes[0]).toMatchObject({ channelId: chId, selected: true, warmupEnabled: true, sentLast24h: 2 });
    const save = await request(app).put(`/api/outreach/campaigns/${campId}/mailboxes`).send({
      mailboxes: [{ channelId: chId, warmupEnabled: true, warmupStartLimit: 5, warmupStep: 5, warmupMax: 30 }],
    });
    expect(save.status).toBe(200);
    expect(queryMock.mock.calls.some((c) => String(c[0]).includes('campaign.mailboxes_updated'))).toBe(true);
    const bad = await request(app).put(`/api/outreach/campaigns/${campId}/mailboxes`).send({ mailboxes: [] });
    expect(bad.status).toBe(422);
    expect(bad.body.code).toBe('OUTREACH_MAILBOX_REQUIRED');
  });

  it('GET /calendar lists scheduled approved drafts in range', async () => {
    const queryMock = vi.fn(async (sql: string) => {
      if (sql.includes('LEFT JOIN channels ch') && sql.includes('d.scheduled_at')) {
        return { rows: [{ id: 'draft-2', lead_id: lead.id, step: 2, subject: 'Re: Quick idea', scheduled_at: '2026-12-21T10:00:00.000Z', company_name: 'Harbor Physio', lead_status: 'contacted', campaign_name: 'Dental groups' }] };
      }
      return { rows: [] };
    });
    const app = await richApp(queryMock);
    const res = await request(app).get('/api/outreach/calendar?from=2026-12-01T00:00:00Z&to=2026-12-31T23:59:59Z');
    expect(res.status).toBe(200);
    expect(res.body.scheduled).toHaveLength(1);
    expect(res.body.scheduled[0].company_name).toBe('Harbor Physio');
    expect(res.body.from).toContain('2026-12-01');
  });

  it('POST /drafts/:id/schedule books, reschedules and cancels future approved drafts', async () => {
    const draftRow = {
      id: 'draft-2', lead_id: lead.id, step: 2, status: 'approved', lead_status: 'contacted',
      company_name: 'Harbor Physio', campaign_id: 'camp-1',
    };
    const queryMock = vi.fn(async (sql: string, params: unknown[] = []) => {
      if (sql.includes('l.company_name, l.campaign_id')) return { rows: [draftRow] };
      if (sql.includes('UPDATE outreach_drafts SET') && sql.includes('scheduled_at = $2')) {
        return { rows: [{ ...draftRow, scheduled_at: params[1] }] };
      }
      if (sql.includes('UPDATE outreach_drafts SET') && sql.includes('scheduled_at = NULL')) {
        return { rows: [{ ...draftRow, scheduled_at: null }] };
      }
      return { rows: [] };
    });
    const app = await richApp(queryMock);
    const future = new Date(Date.now() + 86_400_000).toISOString();
    const res = await request(app).post('/api/outreach/drafts/draft-2/schedule').send({ scheduledAt: future });
    expect(res.status).toBe(200);
    expect(res.body.draft.scheduled_at).toBeTruthy();
    expect(queryMock.mock.calls.some((c) => String(c[0]).includes('draft.scheduled'))).toBe(true);
    const cancel = await request(app).post('/api/outreach/drafts/draft-2/schedule').send({ scheduledAt: null });
    expect(cancel.status).toBe(200);
    expect(queryMock.mock.calls.some((c) => String(c[0]).includes('draft.unscheduled'))).toBe(true);
    const past = await request(app).post('/api/outreach/drafts/draft-2/schedule').send({ scheduledAt: '2020-01-01T00:00:00Z' });
    expect(past.status).toBe(422);
    expect(past.body.code).toBe('OUTREACH_SCHEDULE_PAST');
  });

  it('GET/PUT /booking-link returns and saves the current agent booking link', async () => {
    const link = {
      id: 'bl-1', account_id: 'acct-1', workspace_id: 'ws-1', user_id: 'user-1', token: 'booktok_abcdefghijklmnop',
      timezone: 'UTC', avail_days: [1, 2, 3, 4, 5], window_start: '09:00', window_end: '17:00', slot_minutes: 30, active: true,
    };
    const queryMock = vi.fn(async (sql: string, params: unknown[] = []) => {
      if (sql.includes('FROM outreach_booking_links') && sql.includes('WHERE user_id')) return { rows: [link] };
      if (sql.includes('UPDATE outreach_booking_links SET')) {
        return { rows: [{ ...link, timezone: params[1], avail_days: params[2], window_start: params[3], window_end: params[4], slot_minutes: params[5] }] };
      }
      return { rows: [] };
    });
    const app = await richApp(queryMock);
    const getRes = await request(app).get('/api/outreach/booking-link');
    expect(getRes.status).toBe(200);
    expect(getRes.body.bookingLink.token).toBe(link.token);
    expect(getRes.body.urlPath).toBe(`/book/${link.token}`);
    const putRes = await request(app).put('/api/outreach/booking-link').send({
      timezone: 'Africa/Lagos', availDays: [1, 2, 3, 4], windowStart: '10:00', windowEnd: '16:00', slotMinutes: 45,
    });
    expect(putRes.status).toBe(200);
    expect(putRes.body.bookingLink).toMatchObject({ timezone: 'Africa/Lagos', avail_days: [1, 2, 3, 4], window_start: '10:00', window_end: '16:00', slot_minutes: 45 });
    const bad = await request(app).put('/api/outreach/booking-link').send({ timezone: 'Not/AZone' });
    expect(bad.status).toBe(422);
  });

  it('GET /booking-availability returns the agent calendar and blocks other agents for plain users', async () => {
    const when = new Date(Date.now() + 2 * 86_400_000);
    when.setUTCHours(10, 0, 0, 0);
    while (when.getUTCDay() === 0 || when.getUTCDay() === 6) when.setUTCDate(when.getUTCDate() + 1);
    const queryMock = vi.fn(async (sql: string, params: unknown[] = []) => {
      if (sql.includes('FROM outreach_booking_links WHERE user_id')) {
        return { rows: [{ id: 'bl-1', account_id: 'acct-1', workspace_id: 'ws-1', user_id: '11111111-1111-4111-8111-111111111111', token: 'booktok_abcdefghijklmnop', timezone: 'UTC', avail_days: [1, 2, 3, 4, 5], window_start: '09:00', window_end: '17:00', slot_minutes: 30, active: true }] };
      }
      if (sql.includes('SELECT u.display_name AS user_name')) return { rows: [{ user_name: 'Ada Agent', account_name: 'Acme', workspace_name: 'Support' }] };
      if (sql.includes('FROM outreach_meetings') && sql.includes('lead_id, contact_id, conversation_id')) return { rows: [] };
      if (sql.includes('FROM outreach_calendar_blocks')) return { rows: [] };
      if (sql.includes('FROM users u JOIN accounts a')) return { rows: [{ id: params[2] }] };
      return { rows: [] };
    });
    const app = await richApp(queryMock);
    const res = await request(app).get('/api/outreach/booking-availability');
    expect(res.status).toBe(200);
    expect(res.body.availability.agentName).toBe('Ada Agent');
    expect(res.body.availability.meetings).toEqual([]);
    expect(Array.isArray(res.body.availability.days)).toBe(true);
    const other = await request(app)
      .get('/api/outreach/booking-availability?userId=22222222-2222-4222-8222-222222222222')
      .set('x-test-role', 'agent').set('x-test-permissions', '');
    expect(other.status).toBe(403);
    expect(other.body.code).toBe('CALENDAR_BLOCK_FORBIDDEN');
  });

  it('lists, creates and reassigns meetings', async () => {
    const meeting = {
      id: 'meet-1', account_id: 'acct-1', workspace_id: 'ws-1', assigned_to: 'user-1', title: 'Meeting with Ada',
      scheduled_at: new Date(Date.now() + 86_400_000).toISOString(), duration_minutes: 30, timezone: 'Africa/Lagos',
      status: 'scheduled', lead_id: null, contact_id: null, conversation_id: null, source: 'manual',
    };
    const queryMock = vi.fn(async (sql: string, params: unknown[] = []) => {
      if (sql.includes('FROM users u JOIN accounts a')) return { rows: [{ id: params[2] }] };
      if (sql.includes('FROM outreach_meetings m') && sql.includes('assigned_to = $3')) return { rows: [{ ...meeting, contact_name: 'Ada' }] };
      if (sql.includes('SELECT * FROM outreach_meetings WHERE id = $1')) return { rows: [meeting] };
      if (sql.includes('INSERT INTO outreach_meetings')) return { rows: [meeting] };
      if (sql.includes('UPDATE outreach_meetings SET assigned_to = $2')) return { rows: [{ ...meeting, assigned_to: params[1] }] };
      return { rows: [] };
    });
    const app = await richApp(queryMock);
    const upcoming = await request(app).get('/api/outreach/meetings/upcoming?window=30');
    expect(upcoming.status).toBe(200);
    expect(upcoming.body.meetings).toHaveLength(1);
    const created = await request(app).post('/api/outreach/meetings').send({
      scheduledAt: new Date(Date.now() + 86_400_000).toISOString(), durationMinutes: 30, timezone: 'Africa/Lagos',
    });
    expect(created.status).toBe(201);
    expect(created.body.meeting.id).toBe('meet-1');
    const reassigned = await request(app).post('/api/outreach/meetings/meet-1/reassign').send({ assignedTo: '22222222-2222-4222-8222-222222222222', reason: 'Sick leave' });
    expect(reassigned.status).toBe(200);
    expect(reassigned.body.meeting.assigned_to).toBe('22222222-2222-4222-8222-222222222222');
  });

  it('POST /leads/:id/reassign moves the lead/contact/conversation/future meetings', async () => {
    const queryMock = vi.fn(async (sql: string, params: unknown[] = []) => {
      if (sql.includes('FROM users u JOIN accounts a')) return { rows: [{ id: params[2] }] };
      if (sql.includes('SELECT * FROM outreach_leads WHERE id = $1::uuid')) {
        return { rows: [{ ...lead, owner_id: 'user-1', contact_id: 'ct-1', conversation_id: 'conv-1' }] };
      }
      if (sql.includes('UPDATE outreach_leads SET owner_id = $2::uuid')) return { rows: [{ ...lead, owner_id: params[1] }] };
      if (sql.includes('UPDATE outreach_meetings SET assigned_to = $2::uuid')) return { rows: [{ id: 'meet-1' }] };
      return { rows: [] };
    });
    const app = await richApp(queryMock);
    const res = await request(app).post(`/api/outreach/leads/${lead.id}/reassign`).send({ ownerId: '22222222-2222-4222-8222-222222222222', reason: 'Agent resigned' });
    expect(res.status).toBe(200);
    expect(res.body.meetingsMoved).toBe(1);
    expect(res.body.lead.owner_id).toBe('22222222-2222-4222-8222-222222222222');
    expect(queryMock.mock.calls.some((c) => String(c[0]).includes('UPDATE contacts SET owner_id'))).toBe(true);
    expect(queryMock.mock.calls.some((c) => String(c[0]).includes('UPDATE conversations SET assigned_to'))).toBe(true);
  });

  it('restricts reassignment to supervisors/admins even if the caller has growth.manage', async () => {
    const app = await richApp(vi.fn(async () => ({ rows: [] })));
    const meetingRes = await request(app)
      .post('/api/outreach/meetings/meet-1/reassign')
      .set('x-test-role', 'agent')
      .set('x-test-permissions', 'growth.manage')
      .send({ assignedTo: '22222222-2222-4222-8222-222222222222' });
    expect(meetingRes.status).toBe(403);
    expect(meetingRes.body.code).toBe('GROWTH_REASSIGN_FORBIDDEN');
    const leadRes = await request(app)
      .post(`/api/outreach/leads/${lead.id}/reassign`)
      .set('x-test-role', 'agent')
      .set('x-test-permissions', 'growth.manage')
      .send({ ownerId: '22222222-2222-4222-8222-222222222222' });
    expect(leadRes.status).toBe(403);
    expect(leadRes.body.code).toBe('GROWTH_REASSIGN_FORBIDDEN');
  });

  it('creates/lists/deletes calendar blocks with global restriction', async () => {
    const ownBlock = {
      id: '33333333-3333-4333-8333-333333333333', account_id: 'acct-1', workspace_id: 'ws-1', user_id: '11111111-1111-4111-8111-111111111111',
      title: 'Annual leave', kind: 'leave', start_at: new Date(Date.now() + 3600_000).toISOString(),
      end_at: new Date(Date.now() + 7200_000).toISOString(), timezone: 'Africa/Lagos', auto_reply_enabled: true,
    };
    const queryMock = vi.fn(async (sql: string, params: unknown[] = []) => {
      if (sql.includes('FROM users u JOIN accounts a')) return { rows: [{ id: params[2] }] };
      if (sql.includes('INSERT INTO outreach_calendar_blocks')) return { rows: [ownBlock] };
      if (sql.includes('SELECT user_id FROM outreach_calendar_blocks')) return { rows: [{ user_id: ownBlock.user_id }] };
      if (sql.includes('DELETE FROM outreach_calendar_blocks')) return { rows: [{ id: '33333333-3333-4333-8333-333333333333', title: 'Annual leave' }] };
      if (sql.includes('FROM outreach_calendar_blocks b')) return { rows: [ownBlock] };
      return { rows: [] };
    });
    const app = await richApp(queryMock);
    const list = await request(app).get('/api/outreach/calendar-blocks');
    expect(list.status).toBe(200);
    expect(list.body.blocks).toHaveLength(1);
    const created = await request(app).post('/api/outreach/calendar-blocks').send({
      title: 'Annual leave', kind: 'leave', autoReplyEnabled: true,
      startAt: new Date(Date.now() + 3600_000).toISOString(), endAt: new Date(Date.now() + 7200_000).toISOString(),
    });
    expect(created.status).toBe(201);
    expect(created.body.block.id).toBe('33333333-3333-4333-8333-333333333333');
    const forbidden = await request(app).post('/api/outreach/calendar-blocks')
      .set('x-test-role', 'agent').set('x-test-permissions', '')
      .send({ userId: null, title: 'Global closure', kind: 'holiday', startAt: new Date(Date.now() + 3600_000).toISOString(), endAt: new Date(Date.now() + 7200_000).toISOString() });
    expect(forbidden.status).toBe(403);
    expect(forbidden.body.code).toBe('CALENDAR_BLOCK_FORBIDDEN');
    const deleted = await request(app).delete('/api/outreach/calendar-blocks/33333333-3333-4333-8333-333333333333');
    expect(deleted.status).toBe(200);
    expect(deleted.body.deleted).toBe(true);
  });

  it('lists existing Inbox contacts not in Growth and imports them as leads linked to contact + conversation', async () => {
    const inboxContact = {
      id: '44444444-4444-4444-8444-444444444444', contact_name: 'Oluwatobi Owolabi',
      contact_email: 'tobsowo@gmail.com', phone: null, lifecycle_stage: 'customer', company_name: null,
      owner_id: '11111111-1111-4111-8111-111111111111', conversation_id: '55555555-5555-4555-8555-555555555555',
      conversation_subject: 'Testing ConvoCX', conversation_count: 1, last_message_at: new Date().toISOString(),
      created_at: new Date().toISOString(),
    };
    let insertedLeadParams: unknown[] = [];
    const queryMock = vi.fn(async (sql: string, params: unknown[] = []) => {
      if (sql.includes('FROM contacts ct') && sql.includes('NOT EXISTS')) return { rows: [inboxContact] };
      if (sql.includes('FROM outreach_suppressions')) return { rows: [] };
      if (sql.includes("name = 'Inbox contacts'")) return { rows: [{ id: 'camp-inbox', name: 'Inbox contacts' }] };
      if (sql.includes('INSERT INTO outreach_leads')) {
        insertedLeadParams = params;
        return { rows: [{ id: 'lead-inbox', status: 'qualified', company_name: params[5], contact_email: params[8] }] };
      }
      if (sql.includes('INSERT INTO outreach_activities')) return { rows: [] };
      return { rows: [] };
    });
    const app = await richApp(queryMock);
    const list = await request(app).get('/api/outreach/inbox-contacts');
    expect(list.status).toBe(200);
    expect(list.body.contacts[0].contact_email).toBe('tobsowo@gmail.com');
    expect(list.body.contacts[0].conversation_subject).toBe('Testing ConvoCX');

    const imported = await request(app).post('/api/outreach/inbox-contacts/import').send({ contactIds: [inboxContact.id] });
    expect(imported.status).toBe(201);
    expect(imported.body).toMatchObject({ imported: 1, skipped: 0 });
    expect(insertedLeadParams[3]).toBe(inboxContact.id);
    expect(insertedLeadParams[4]).toBe(inboxContact.conversation_id);
    expect(insertedLeadParams[10]).toBe('qualified');
    expect(String(insertedLeadParams[12])).toContain('Existing Inbox contact');

    const denied = await request(app).post('/api/outreach/inbox-contacts/import')
      .set('x-test-role', 'agent').set('x-test-permissions', '').send({});
    expect(denied.status).toBe(403);
  });

  it('lets supervisors load and save another agent’s booking link but blocks agents', async () => {
    const targetAccountBookingRow = {
      id: 'bl-2', account_id: 'acct-1', workspace_id: 'ws-1', user_id: '22222222-2222-4222-8222-222222222222',
      token: 'booktok_target_agent_123', timezone: 'UTC', avail_days: [1, 2, 3, 4, 5],
      window_start: '09:00', window_end: '17:00', slot_minutes: 30, active: true,
    };
    const queryMock = vi.fn(async (sql: string) => {
      if (sql.includes('FROM users u JOIN accounts a')) return { rows: [{ id: 'user-2' }] };
      if (sql.includes('FROM outreach_booking_links WHERE user_id')) return { rows: [targetAccountBookingRow] };
      if (sql.includes('UPDATE outreach_booking_links')) return { rows: [{ ...targetAccountBookingRow, window_start: '10:00' }] };
      return { rows: [] };
    });
    const app = await richApp(queryMock);
    const get = await request(app).get('/api/outreach/booking-link?userId=22222222-2222-4222-8222-222222222222');
    expect(get.status).toBe(200);
    expect(get.body.bookingLink.user_id).toBe('22222222-2222-4222-8222-222222222222');
    const save = await request(app).put('/api/outreach/booking-link').send({ userId: '22222222-2222-4222-8222-222222222222', windowStart: '10:00' });
    expect(save.status).toBe(200);
    expect(save.body.bookingLink.window_start).toBe('10:00');
    const denied = await request(app).get('/api/outreach/booking-link?userId=22222222-2222-4222-8222-222222222222')
      .set('x-test-role', 'agent').set('x-test-permissions', '');
    expect(denied.status).toBe(403);
    expect(denied.body.code).toBe('CALENDAR_BLOCK_FORBIDDEN');
  });

  it('paywalls Growth routes when the plan lacks campaigns', async () => {
    const queryMock = vi.fn(async (sql: string) => {
      if (sql.includes('FROM enterprise_plans')) return { rows: [{ limits: { features: [] } }] };
      return { rows: [] };
    });
    const app = await richApp(queryMock);
    const res = await request(app).get('/api/outreach/overview');
    expect(res.status).toBe(402);
    expect(res.body.code).toBe('FEATURE_NOT_INCLUDED');
    expect(res.body.feature).toBe('campaigns');
  });
});
