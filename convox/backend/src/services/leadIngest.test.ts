import { describe, it, expect, vi } from 'vitest';
import type { Pool } from 'pg';
import { normalizeLead, buildTestLeadPayload, isLeadProvider, ingestLeadWebhook } from './leadIngest';

describe('leadIngest normalization', () => {
  it('normalizes Facebook/Instagram Lead Ads field_data', () => {
    const payload = buildTestLeadPayload('facebook-leads', { name: 'Ada Lovelace', email: 'ada@acme.co', phone: '+2348012345678', company: 'Acme Retail' });
    const lead = normalizeLead('facebook-leads', payload);
    expect(lead.name).toBe('Ada Lovelace');
    expect(lead.email).toBe('ada@acme.co');
    expect(lead.phone).toBe('+2348012345678');
    expect(lead.company).toBe('Acme Retail');
    expect(lead.formName).toBe('Demo request form');
    expect(lead.campaignName).toBe('Q4 Lead Campaign');
  });

  it('normalizes Facebook Graph API lead field_data', () => {
    const lead = normalizeLead('facebook-leads', { form_id: 'f1', campaign_id: 'c1' }, {
      id: 'lg-1', created_time: '2026-12-17T10:00:00Z', form_id: 'form-42',
      field_data: [
        { name: 'full_name', values: ['Bola Adeyemi'] },
        { name: 'email', values: ['BOLA@example.com'] },
        { name: 'phone_number', values: ['+2348099999999'] },
        { name: 'company_name', values: ['Northwind'] },
      ],
    });
    expect(lead.name).toBe('Bola Adeyemi');
    expect(lead.email).toBe('bola@example.com');
    expect(lead.company).toBe('Northwind');
    expect(lead.externalId).toBe('lg-1');
    expect(lead.formName).toBe('Form form-42');
  });

  it('normalizes LinkedIn, Google Ads, TikTok and generic payloads', () => {
    const li = normalizeLead('linkedin-leads', buildTestLeadPayload('linkedin-leads', { name: 'Ada Lovelace', email: 'ada@li.co' }));
    expect(li.name).toBe('Ada Lovelace');
    expect(li.email).toBe('ada@li.co');
    expect(li.company).toBe('Acme Retail');

    const ga = normalizeLead('google-ads', buildTestLeadPayload('google-ads', { name: 'Ada Google', email: 'ada@ads.co' }));
    expect(ga.name).toBe('Ada Google');
    expect(ga.email).toBe('ada@ads.co');
    expect(ga.phone).toBe('+2348015550101');

    const tt = normalizeLead('tiktok-leads', buildTestLeadPayload('tiktok-leads', { name: 'Ada TikTok', email: 'ada@tt.co' }));
    expect(tt.name).toBe('Ada TikTok');
    expect(tt.email).toBe('ada@tt.co');

    const web = normalizeLead('webhook-leads', { name: 'Ada Web', email: 'ada@web.co', phone: '0801', company: 'Acme', message: 'Hello' });
    expect(web.name).toBe('Ada Web');
    expect(web.message).toBe('Hello');
    expect(isLeadProvider('facebook-leads')).toBe(true);
    expect(isLeadProvider('paystack')).toBe(false);
  });
});

describe('ingestLeadWebhook', () => {
  it('creates/matches contacts, follow-up task and lead event', async () => {
    const calls: Array<{ sql: string; params: unknown[] }> = [];
    const queryMock = vi.fn(async (sql: string, params: unknown[] = []) => {
      calls.push({ sql, params });
      if (sql.includes('FROM contacts') && sql.includes('LOWER(email)')) return { rows: [{ id: 'ct-new', name: null }] };
      if (sql.includes('INSERT INTO contact_identities')) return { rows: [] };
      if (sql.includes('FROM companies')) return { rows: [] };
      if (sql.includes('INSERT INTO companies')) return { rows: [{ id: 'co-1' }] };
      if (sql.includes('INSERT INTO integration_events')) return { rows: [{ id: 'evt-lead-1' }] };
      if (sql.includes('INSERT INTO crm_tasks')) return { rows: [{ id: 'task-lead-1' }] };
      return { rows: [] };
    });
    const pg = { query: queryMock } as unknown as Pool;
    const res = await ingestLeadWebhook(pg, {
      id: 'conn-1', account_id: 'acct-1', workspace_id: 'ws-1', credentials: {}, connected_by: 'user-1',
    }, 'facebook-leads', buildTestLeadPayload('facebook-leads', { name: 'Ada Lead', email: 'ada.lead@acme.co' }));
    expect(res.results).toHaveLength(1);
    expect(res.results[0].contactId).toBe('ct-new');
    expect(res.results[0].taskId).toBe('task-lead-1');
    expect(res.results[0].eventId).toBe('evt-lead-1');
    expect(res.results[0].lead.email).toBe('ada.lead@acme.co');
    const taskCall = calls.find((c) => c.sql.includes('INSERT INTO crm_tasks'));
    expect(String(taskCall?.params[3])).toContain('Follow up with new Facebook Lead Ads lead');
    const contactUpdate = calls.find((c) => c.sql.includes('UPDATE contacts SET') && c.sql.includes('lifecycle_stage'))?.sql ?? '';
    expect(contactUpdate).toContain("lifecycle_stage");
    expect(calls.some((c) => c.sql.includes('INSERT INTO integration_events') && String(c.params[1]).includes('"event_type":"lead.created"'))).toBe(true);
  });
});
