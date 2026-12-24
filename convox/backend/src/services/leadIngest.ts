/**
 * Lead-platform ingestion (Facebook/Instagram Lead Ads, LinkedIn Lead Gen
 * Forms, Google Ads Lead Forms, TikTok Lead Generation, website/custom lead
 * webhook).
 *
 * Each provider's webhook payload is normalized into a lead record, matched
 * or created as a CRM contact (lifecycle = lead, lead source set), given an
 * automatic follow-up task, and stored as an integration_event so it appears
 * in the contact timeline and the conversation Business context.
 */
import type { Pool } from 'pg';
import { config } from '../config';
import { logger } from '../config/logger';
import { matchOrCreateContact } from './integrations';

export const LEAD_PROVIDERS = [
  'facebook-leads', 'instagram-leads', 'linkedin-leads', 'google-ads', 'tiktok-leads', 'webhook-leads',
] as const;
export type LeadProvider = (typeof LEAD_PROVIDERS)[number];

export function isLeadProvider(provider: string): provider is LeadProvider {
  return (LEAD_PROVIDERS as readonly string[]).includes(provider);
}

export const LEAD_PROVIDER_LABELS: Record<string, string> = {
  'facebook-leads': 'Facebook Lead Ads',
  'instagram-leads': 'Instagram Lead Ads',
  'linkedin-leads': 'LinkedIn Lead Gen',
  'google-ads': 'Google Ads Lead Form',
  'tiktok-leads': 'TikTok Lead Gen',
  'webhook-leads': 'Web Lead',
};

export interface NormalizedLead {
  name?: string;
  firstName?: string;
  lastName?: string;
  email?: string;
  phone?: string;
  company?: string;
  jobTitle?: string;
  message?: string;
  city?: string;
  formName?: string;
  campaignName?: string;
  externalId?: string;
  status?: string;
  submittedAt?: string;
}

type Rec = Record<string, unknown>;
const obj = (v: unknown): Rec => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Rec) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string | undefined => {
  if (typeof v === 'string' && v.trim()) return v.trim();
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  return undefined;
};
const lowerKey = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

function fromKeyValues(pairs: Array<[string, unknown]>): NormalizedLead {
  const map = new Map<string, string>();
  for (const [k, v] of pairs) {
    const s = str(v);
    if (s) map.set(lowerKey(k), s);
  }
  const pick = (...keys: string[]) => {
    for (const key of keys) {
      const hit = map.get(lowerKey(key));
      if (hit) return hit;
    }
    return undefined;
  };
  const first = pick('firstname', 'first_name', 'first');
  const last = pick('lastname', 'last_name', 'last');
  const full = pick('fullname', 'full_name', 'name', 'contactname', 'customername');
  const name = full || [first, last].filter(Boolean).join(' ') || undefined;
  const email = pick('email', 'emailaddress', 'email_address', 'workemail', 'work_email')?.toLowerCase();
  const phone = pick('phone', 'phonenumber', 'phone_number', 'mobile', 'mobilephone', 'whatsapp');
  const company = pick('company', 'companyname', 'company_name', 'organisation', 'organization', 'businessname', 'account');
  const jobTitle = pick('jobtitle', 'job_title', 'title', 'designation', 'role');
  const message = pick('message', 'notes', 'comments', 'question', 'description', 'enquiry', 'enquirytype');
  const city = pick('city', 'location', 'town');
  const formName = pick('formname', 'form_name', 'form', 'formtitle', 'form_title', 'leadform');
  const campaignName = pick('campaignname', 'campaign_name', 'campaign', 'adname', 'ad_name', 'utmcampaign');
  const externalId = pick('id', 'leadid', 'lead_id', 'leadgenid', 'leadgen_id', 'submissionid', 'reference');
  const status = pick('status', 'leadstatus', 'lead_status', 'stage') || 'new';
  return {
    name, firstName: first, lastName: last, email, phone, company, jobTitle,
    message, city, formName, campaignName, externalId, status,
    submittedAt: pick('createdtime', 'created_time', 'submittedat', 'submitted_at', 'timestamp'),
  };
}

function pairsFromFieldData(fieldData: unknown): Array<[string, unknown]> {
  const out: Array<[string, unknown]> = [];
  if (Array.isArray(fieldData)) {
    for (const f of fieldData) {
      const rec = obj(f);
      const key = str(rec.name) ?? str(rec.key) ?? str(rec.field) ?? str(rec.column_name) ?? str(rec.question);
      if (!key) continue;
      const val = Array.isArray(rec.values) ? rec.values[0] : (rec.values ?? rec.value ?? rec.string_value ?? rec.answer ?? rec.answer_text);
      out.push([key, val]);
    }
  } else if (fieldData && typeof fieldData === 'object') {
    for (const [k, v] of Object.entries(fieldData as Rec)) out.push([k, Array.isArray(v) ? v[0] : v]);
  }
  return out;
}

function directPairs(src: Rec): Array<[string, unknown]> {
  return Object.entries(src).filter((entry) => typeof entry[1] !== 'object' || entry[1] === null);
}

/**
 * Normalize a single lead submission for a provider. For Facebook Lead Ads
 * the caller may supply `graphLead` (already fetched from Graph API).
 */
export function normalizeLead(provider: string, payload: unknown, graphLead?: unknown): NormalizedLead {
  const root = obj(payload);
  const lead = obj(root.lead);
  const graph = graphLead ? obj(graphLead) : {};
  if (provider === 'facebook-leads' || provider === 'instagram-leads') {
    const fieldPairs = [
      ...pairsFromFieldData(graph.field_data),
      ...pairsFromFieldData(root.field_data ?? lead.field_data ?? root.form_data ?? lead.form_data ?? root.fields ?? lead.fields),
    ];
    const merged: Array<[string, unknown]> = [
      ['id', str(graph.id) ?? str(root.leadgen_id) ?? str(root.leadgenId) ?? str(lead.id)],
      ['created_time', str(graph.created_time) ?? str(root.created_time)],
      ['form_id', str(graph.form_id) ?? str(root.form_id)],
      ['form_name', str(root.formName) ?? str(root.form_name) ?? str(lead.formName)],
      ['campaign_name', str(root.campaignName) ?? str(root.campaign_name) ?? str(root.campaign) ?? str(lead.campaignName)],
      ['status', str(root.status) ?? str(lead.status) ?? 'new'],
      ...directPairs(lead),
      ...directPairs(root),
      ...fieldPairs,
    ];
    const normalized = fromKeyValues(merged);
    if (graph.form_id && !normalized.formName) normalized.formName = `Form ${graph.form_id}`;
    if (root.campaign_id && !normalized.campaignName) normalized.campaignName = `Campaign ${root.campaign_id}`;
    return normalized;
  }
  if (provider === 'linkedin-leads') {
    const source = Object.keys(lead).length ? lead : root;
    return fromKeyValues([
      ...directPairs(source),
      ...pairsFromFieldData(source.values ?? root.values ?? source.fields),
      ...directPairs(root),
    ]);
  }
  if (provider === 'google-ads') {
    const cols = arr(root.user_column_data ?? root.userColumnData ?? lead.user_column_data ?? root.lead_form_submission_data ?? root.leadFormSubmissionData);
    const pairs = pairsFromFieldData(cols);
    const extra = obj(root.lead ?? root);
    return fromKeyValues([
      ['id', str(root.lead_id) ?? str(root.leadId) ?? str(root.id)],
      ['form_id', str(root.form_id)],
      ['campaign_id', str(root.campaign_id)],
      ['status', 'new'],
      ...pairs,
      ...directPairs(obj(root.lead)),
      ...(Object.keys(extra).length ? directPairs(extra) : []),
    ]);
  }
  if (provider === 'tiktok-leads') {
    const answers = arr(root.answers ?? lead.answers ?? root.fields);
    const pairs = pairsFromFieldData(answers);
    const source = Object.keys(lead).length ? lead : root;
    return fromKeyValues([
      ['id', str(root.lead_id) ?? str(root.leadId) ?? str(root.id)],
      ['campaign_name', str(root.campaign_name) ?? str(root.campaignName)],
      ['form_name', str(root.form_name) ?? str(root.formName)],
      ['status', 'new'],
      ...pairs,
      ...directPairs(source),
    ]);
  }
  // webhook-leads / generic
  const source = Object.keys(lead).length ? lead : root;
  return fromKeyValues([...directPairs(source), ...pairsFromFieldData(root.fields ?? root.field_data)]);
}

function facebookLeadEntries(payload: unknown): Array<{ leadgenId?: string; formId?: string; pageId?: string; adId?: string; createdTime?: string }> {
  const root = obj(payload);
  const out: Array<{ leadgenId?: string; formId?: string; pageId?: string; adId?: string; createdTime?: string }> = [];
  for (const entry of arr(root.entry)) {
    const e = obj(entry);
    for (const change of arr(e.changes)) {
      const c = obj(change);
      const value = obj(c.value);
      if ((str(c.field) === 'leadgen' || !c.field) && (value.leadgen_id || value.leadgenId)) {
        out.push({
          leadgenId: str(value.leadgen_id) ?? str(value.leadgenId),
          formId: str(value.form_id) ?? str(value.formId),
          pageId: str(value.page_id) ?? str(value.pageId) ?? str(e.id),
          adId: str(value.ad_id) ?? str(value.adId),
          createdTime: str(value.created_time) ?? str(value.createdTime),
        });
      }
    }
  }
  if (out.length === 0 && (root.leadgen_id || root.leadgenId) && !root.field_data && !root.fields && !root.lead) {
    out.push({
      leadgenId: str(root.leadgen_id) ?? str(root.leadgenId),
      formId: str(root.form_id),
      pageId: str(root.page_id),
      adId: str(root.ad_id),
      createdTime: str(root.created_time),
    });
  }
  if (out.length === 0) out.push({});
  return out;
}

export interface LeadConnection {
  id: string;
  account_id: string;
  workspace_id: string | null;
  credentials: Record<string, unknown>;
  connected_by?: string | null;
}

export interface LeadIngestResult {
  eventId: string;
  contactId: string | null;
  taskId: string | null;
  lead: NormalizedLead;
}

async function fetchFacebookLead(leadgenId: string, accessToken: string): Promise<unknown | null> {
  try {
    const url = `https://graph.facebook.com/${config.meta.apiVersion}/${encodeURIComponent(leadgenId)}?fields=id,created_time,form_id,field_data,ad_id,campaign_id&access_token=${encodeURIComponent(accessToken)}`;
    const res = await fetch(url);
    if (!res.ok) {
      logger.warn({ status: res.status, leadgenId }, 'Facebook lead fetch failed');
      return null;
    }
    return await res.json();
  } catch (err) {
    logger.warn({ err, leadgenId }, 'Facebook lead fetch error');
    return null;
  }
}

async function findOrCreateCompany(pg: Pool, accountId: string, workspaceId: string | null, name?: string): Promise<string | null> {
  const clean = name?.trim().slice(0, 255);
  if (!clean) return null;
  try {
    const existing = await pg.query<{ id: string }>(
      `SELECT id FROM companies WHERE account_id = $1 AND workspace_id IS NOT DISTINCT FROM $2::uuid AND lower(name) = lower($3) LIMIT 1`,
      [accountId, workspaceId, clean],
    );
    if (existing.rows[0]) return existing.rows[0].id;
    const ins = await pg.query<{ id: string }>(
      `INSERT INTO companies (account_id, workspace_id, name) VALUES ($1, $2, $3) RETURNING id`,
      [accountId, workspaceId, clean],
    );
    return ins.rows[0]?.id ?? null;
  } catch {
    return null;
  }
}

/** Ingest one or more leads from a provider webhook payload. */
export async function ingestLeadWebhook(
  pg: Pool,
  conn: LeadConnection,
  provider: string,
  payload: unknown,
): Promise<{ results: LeadIngestResult[] }> {
  const creds = conn.credentials ?? {};
  const accessToken = str(creds.pageAccessToken) ?? str(creds.accessToken);
  const label = LEAD_PROVIDER_LABELS[provider] ?? provider;
  const results: LeadIngestResult[] = [];

  let rawEntries: Array<{ payload: unknown; graphLead?: unknown }> = [{ payload }];
  if (provider === 'facebook-leads' || provider === 'instagram-leads') {
    const fbEntries = facebookLeadEntries(payload);
    rawEntries = [];
    for (const entry of fbEntries) {
      let graphLead: unknown = undefined;
      if (entry.leadgenId && accessToken) {
        graphLead = (await fetchFacebookLead(entry.leadgenId, accessToken)) ?? undefined;
      }
      rawEntries.push({
        payload: {
          ...obj(payload),
          leadgen_id: entry.leadgenId,
          form_id: entry.formId,
          page_id: entry.pageId,
          ad_id: entry.adId,
          created_time: entry.createdTime,
        },
        graphLead,
      });
    }
  }

  for (const raw of rawEntries) {
    const lead = normalizeLead(provider, raw.payload, raw.graphLead);
    if (!lead.email && !lead.phone) {
      logger.warn({ provider }, 'Lead webhook skipped — no email or phone in payload');
      continue;
    }
    const contactId = await matchOrCreateContact(pg, {
      accountId: conn.account_id,
      workspaceId: conn.workspace_id,
      provider,
      customer: {
        email: lead.email,
        phone: lead.phone,
        name: lead.name,
        externalRef: lead.externalId,
      },
    });
    const sourceLabel = [label, lead.formName, lead.campaignName].filter(Boolean).join(' · ').slice(0, 120);
    if (contactId) {
      const companyId = await findOrCreateCompany(pg, conn.account_id, conn.workspace_id, lead.company);
      await pg.query(
        `UPDATE contacts SET
           lifecycle_stage = CASE WHEN lifecycle_stage IS NULL OR lifecycle_stage = '' OR lifecycle_stage = 'lead' THEN 'lead' ELSE lifecycle_stage END,
           lead_source = COALESCE(lead_source, $2),
           owner_id = COALESCE(owner_id, $3::uuid),
           company_id = COALESCE(company_id, $4::uuid),
           name = COALESCE(NULLIF(name, ''), $5),
           updated_at = NOW()
         WHERE id = $1::uuid AND account_id = $6`,
        [contactId, sourceLabel, conn.connected_by ?? null, companyId, lead.name ?? null, conn.account_id],
      ).catch(() => undefined);
    }
    const normalizedPayload = JSON.stringify({
      provider,
      event_type: 'lead.created',
      lead: {
        ...lead,
        company: lead.company ?? null,
        formName: lead.formName ?? null,
        campaignName: lead.campaignName ?? null,
        status: lead.status ?? 'new',
      },
    });
    const evRes = await pg.query<{ id: string }>(
      `INSERT INTO integration_events (provider, payload, account_id, connection_id, contact_id, event_type, created_at)
       VALUES ($1, $2, $3, $4, $5, 'lead.created', NOW()) RETURNING id`,
      [provider, normalizedPayload.slice(0, 20000), conn.account_id, conn.id, contactId],
    );
    let taskId: string | null = null;
    if (contactId) {
      const dueAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
      const title = `Follow up with new ${label} lead${lead.name ? ` — ${lead.name}` : ''}`.slice(0, 255);
      const taskRes = await pg.query<{ id: string }>(
        `INSERT INTO crm_tasks (account_id, workspace_id, contact_id, title, notes, due_at, status, priority, assigned_to, created_by)
         VALUES ($1, $2, $3::uuid, $4, $5, $6::timestamptz, 'open', 'high', $7::uuid, $7::uuid) RETURNING id`,
        [
          conn.account_id, conn.workspace_id, contactId, title,
          [lead.message, lead.company ? `Company: ${lead.company}` : null, lead.formName ? `Form: ${lead.formName}` : null, lead.campaignName ? `Campaign: ${lead.campaignName}` : null].filter(Boolean).join('\n') || null,
          dueAt, conn.connected_by ?? null,
        ],
      ).catch(() => ({ rows: [] as Array<{ id: string }> }));
      taskId = taskRes.rows[0]?.id ?? null;
    }
    results.push({ eventId: evRes.rows[0]?.id ?? '', contactId, taskId, lead });
  }
  return { results };
}

/** Sample payload used by "Send test lead" so admins can verify the pipeline. */
export function buildTestLeadPayload(provider: string, overrides?: Partial<NormalizedLead>): unknown {
  const stamp = Date.now().toString(36);
  const lead = {
    name: overrides?.name ?? 'Ada Lead',
    email: overrides?.email ?? `lead-${stamp}@example.com`,
    phone: overrides?.phone ?? '+2348015550101',
    company: overrides?.company ?? 'Acme Retail',
    jobTitle: overrides?.jobTitle ?? 'Operations Manager',
    message: overrides?.message ?? 'Interested in a quote for 50 units.',
    city: overrides?.city ?? 'Lagos',
    formName: overrides?.formName ?? 'Demo request form',
    campaignName: overrides?.campaignName ?? 'Q4 Lead Campaign',
    status: 'new',
    externalId: overrides?.externalId ?? `test-${stamp}`,
  };
  if (provider === 'facebook-leads' || provider === 'instagram-leads') {
    return {
      object: 'page',
      leadgen_id: lead.externalId,
      form_id: 'demo-form-1',
      campaign_id: 'demo-campaign-1',
      created_time: Math.floor(Date.now() / 1000),
      formName: lead.formName,
      campaignName: lead.campaignName,
      lead: {
        field_data: [
          { name: 'full_name', values: [lead.name] },
          { name: 'email', values: [lead.email] },
          { name: 'phone_number', values: [lead.phone] },
          { name: 'company_name', values: [lead.company] },
          { name: 'job_title', values: [lead.jobTitle] },
          { name: 'city', values: [lead.city] },
        ],
      },
    };
  }
  if (provider === 'linkedin-leads') {
    return {
      leadId: lead.externalId,
      firstName: lead.name.split(' ')[0],
      lastName: lead.name.split(' ').slice(1).join(' ') || 'Lead',
      emailAddress: lead.email,
      phoneNumber: lead.phone,
      companyName: lead.company,
      title: lead.jobTitle,
      formName: lead.formName,
      campaignName: lead.campaignName,
      status: 'new',
    };
  }
  if (provider === 'google-ads') {
    return {
      lead_id: lead.externalId,
      form_id: 'demo-google-form',
      campaign_id: 'demo-google-campaign',
      user_column_data: [
        { column_name: 'FULL_NAME', string_value: lead.name },
        { column_name: 'EMAIL', string_value: lead.email },
        { column_name: 'PHONE_NUMBER', string_value: lead.phone },
        { column_name: 'COMPANY_NAME', string_value: lead.company },
        { column_name: 'CITY', string_value: lead.city },
      ],
    };
  }
  if (provider === 'tiktok-leads') {
    return {
      lead_id: lead.externalId,
      form_name: lead.formName,
      campaign_name: lead.campaignName,
      answers: [
        { question: 'Full name', answer: lead.name },
        { question: 'Email', answer: lead.email },
        { question: 'Phone number', answer: lead.phone },
        { question: 'Company name', answer: lead.company },
      ],
    };
  }
  return {
    id: lead.externalId,
    name: lead.name,
    email: lead.email,
    phone: lead.phone,
    company: lead.company,
    message: lead.message,
    formName: lead.formName,
    campaignName: lead.campaignName,
    status: 'new',
  };
}
