import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../utils/crypto', () => ({
  encrypt: (s: string) => `enc:${Buffer.from(s).toString('base64')}`,
  decrypt: (s: string) => Buffer.from(String(s).slice(4), 'base64').toString('utf8'),
}));

import { getProviderStatus, saveProviderSettings, enrichLeadFromHunter, verifyLeadMailbox, verifyLeadMailboxWithHunter, verifyLeadMailboxWithListclean, cleanUnsentLeadsWithListclean, startListcleanBatchClean, pollListcleanBatchJob, processPendingListcleanJobs, EnrichmentError } from './contactEnrichment';

function makePg() {
  const settings = new Map<string, unknown>();
  let savedLead: Record<string, unknown> = {
    id: 'lead-1', campaign_id: 'camp-1', company_name: 'Harbor Physio', domain: 'harborphysio.example',
    website_url: 'https://harborphysio.example', contact_email: null, contact_name: 'Maya Chen', contact_title: 'Owner', contact_id: 'ct-1',
  };
  const queries: Array<{ sql: string; params: unknown[] }> = [];
  const pg = {
    query: vi.fn(async (sql: string, params: unknown[] = []) => {
      queries.push({ sql, params });
      if (sql.includes('FROM workspace_settings WHERE workspace_id')) {
        const v = settings.get(String(params[1]));
        return { rows: v === undefined ? [] : [{ value: v }] };
      }
      if (sql.includes('INSERT INTO workspace_settings')) {
        settings.set(String(params[1]), JSON.parse(String(params[2])));
        return { rows: [] };
      }
      if (sql.includes('UPDATE outreach_leads')) {
        savedLead = { ...savedLead, email_status: params[1], email_verified_at: new Date().toISOString(), email_status_note: params[2] };
        return { rows: [savedLead] };
      }
      if (sql.includes('FROM outreach_leads')) return { rows: String(params[0]) === 'lead-1' ? [savedLead] : [] };
      if (sql.includes('INSERT INTO outreach_activities')) return { rows: [] };
      return { rows: [] };
    }),
  };
  return { pg, queries, setLead: (l: Record<string, unknown>) => { savedLead = { ...savedLead, ...l }; } };
}

const localValid = vi.fn(async () => ({
  status: 'valid' as const, roleBased: false, freeEmail: false, reason: 'Mail server found',
  mxHosts: ['mx.harborphysio.example'], checkedAt: new Date().toISOString(),
}));

describe('contact enrichment providers', () => {
  beforeEach(() => vi.clearAllMocks());

  it('stores Hunter keys encrypted, masks them, and requires enabled+configured', async () => {
    const { pg } = makePg();
    expect((await getProviderStatus(pg as never, 'ws-1')).providers.hunter).toEqual({ configured: false, enabled: false, keyHint: null });
    const saved = await saveProviderSettings(pg as never, 'ws-1', { hunterApiKey: 'hunter-secret-key-1234', hunterEnabled: true });
    expect(saved.providers.hunter).toEqual({ configured: true, enabled: true, keyHint: '1234' });
    const stored = (pg.query as ReturnType<typeof vi.fn>).mock.calls.find((c) => String(c[0]).includes('INSERT INTO workspace_settings'))?.[1]?.[2];
    expect(String(stored)).toContain('apiKeyEnc');
    expect(String(stored)).not.toContain('hunter-secret-key-1234');
    const cleared = await saveProviderSettings(pg as never, 'ws-1', { clearHunterKey: true });
    expect(cleared.providers.hunter).toEqual({ configured: false, enabled: false, keyHint: null });
  });

  it('searches Hunter.io only when enabled and ranks decision makers first', async () => {
    const { pg } = makePool();
    await expect(enrichLeadFromHunter(pg as never, { accountId: 'acct-1', workspaceId: 'ws-1', userId: 'u1', leadId: 'lead-1' }))
      .rejects.toMatchObject({ status: 422, code: 'ENRICHMENT_NOT_CONFIGURED' });
    await saveProviderSettings(pg as never, 'ws-1', { hunterApiKey: 'hunter-secret-key-1234', hunterEnabled: true });
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ data: { emails: [
      { value: 'support@harborphysio.example', confidence: 95, position: 'Support', verification: { status: 'valid' } },
      { value: 'maya@harborphysio.example', first_name: 'Maya', last_name: 'Chen', position: 'Clinic Owner', confidence: 88, verification: { status: 'accept_all' } },
      { value: 'you@yourcompany.com', position: 'Founder', confidence: 99 },
    ] } }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    const res = await enrichLeadFromHunter(pg as never, {
      accountId: 'acct-1', workspaceId: 'ws-1', userId: 'u1', leadId: 'lead-1', fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(res.domain).toBe('harborphysio.example');
    expect(res.candidates.map((c) => c.email)).toEqual(['maya@harborphysio.example', 'support@harborphysio.example']);
    expect(res.candidates[0]).toMatchObject({ name: 'Maya Chen', decisionMaker: true, position: 'Clinic Owner' });
    expect(res.candidates[1].decisionMaker).toBe(false);
    const calledUrl = String(fetchImpl.mock.calls[0][0]);
    expect(calledUrl).toContain('api.hunter.io/v2/domain-search');
    expect(calledUrl).toContain('domain=harborphysio.example');
  });

  it('checks a specific mailbox via Hunter and flags bounces, catch-all domains and free inboxes', async () => {
    const { pg, setLead } = makePool();
    setLead({ contact_email: 'maya@harborphysio.com' });
    const local = vi.fn(async () => ({
      status: 'valid' as const, roleBased: false, freeEmail: false, reason: 'Mail server found',
      mxHosts: ['mx.harborphysio.example'], checkedAt: new Date().toISOString(),
    }));
    await expect(verifyLeadMailboxWithHunter(pg as never, {
      accountId: 'acct-1', workspaceId: 'ws-1', userId: 'u1', leadId: 'lead-1', verifyImpl: local as never,
    })).rejects.toMatchObject({ status: 422, code: 'ENRICHMENT_NOT_CONFIGURED' });
    await saveProviderSettings(pg as never, 'ws-1', { hunterApiKey: 'hunter-secret-key-1234', hunterEnabled: true });
    const state = { pg, setLead };

    // Undeliverable mailbox: invalid, so approval/sending is blocked.
    state.setLead({ contact_email: 'maya@harborphysio.com' });
    const bounceFetch = vi.fn(async () => new Response(JSON.stringify({ data: { status: 'invalid', result: 'undeliverable', score: 0, smtp_check: false } }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    const bounced = await verifyLeadMailboxWithHunter(state.pg as never, {
      accountId: 'acct-1', workspaceId: 'ws-1', userId: 'u1', leadId: 'lead-1',
      fetchImpl: bounceFetch as unknown as typeof fetch, verifyImpl: local as never,
    });
    expect(bounced.verification).toMatchObject({ status: 'invalid', provider: 'hunter', mailboxResult: 'undeliverable', score: 0 });
    expect(bounced.verification.reason).toContain('would likely bounce');
    expect((bounced.lead as { email_status: string }).email_status).toBe('invalid');
    expect(String(bounceFetch.mock.calls[0][0])).toContain('api.hunter.io/v2/email-verifier?email=maya%40harborphysio.com');

    // Deliverable mailbox.
    const okFetch = vi.fn(async () => new Response(JSON.stringify({ data: { status: 'valid', result: 'deliverable', score: 95, smtp_check: true } }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    const ok = await verifyLeadMailboxWithHunter(state.pg as never, {
      accountId: 'acct-1', workspaceId: 'ws-1', userId: 'u1', leadId: 'lead-1',
      fetchImpl: okFetch as unknown as typeof fetch, verifyImpl: local as never,
    });
    expect(ok.verification).toMatchObject({ status: 'valid', score: 95, smtpCheck: true });
    expect(ok.verification.reason).toContain('appeared deliverable');

    // Catch-all domain: inconclusive and risky, not falsely marked valid.
    const catchAllFetch = vi.fn(async () => new Response(JSON.stringify({ data: { status: 'accept_all', result: 'risky', score: 40, accept_all: true } }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    const catchAll = await verifyLeadMailboxWithHunter(state.pg as never, {
      accountId: 'acct-1', workspaceId: 'ws-1', userId: 'u1', leadId: 'lead-1',
      fetchImpl: catchAllFetch as unknown as typeof fetch, verifyImpl: local as never,
    });
    expect(catchAll.verification).toMatchObject({ status: 'unknown', acceptAll: true });
    expect(catchAll.verification.reason).toContain('catch-all');

    // Free inbox is a legitimate small-business address, not rejected.
    const freeLocal = vi.fn(async () => ({
      status: 'valid' as const, roleBased: false, freeEmail: true, reason: 'Mail server found',
      mxHosts: ['gmail-smtp-in.l.google.com'], checkedAt: new Date().toISOString(),
    }));
    state.setLead({ contact_email: 'owner@gmail.com' });
    const freeOk = await verifyLeadMailboxWithHunter(state.pg as never, {
      accountId: 'acct-1', workspaceId: 'ws-1', userId: 'u1', leadId: 'lead-1',
      fetchImpl: okFetch as unknown as typeof fetch, verifyImpl: freeLocal as never,
    });
    expect(freeOk.verification).toMatchObject({ status: 'valid', freeEmail: true });
    expect(freeOk.verification.reason).toContain('free inbox');
  });

  it('does not spend Hunter credits on locally invalid or missing emails', async () => {
    const { pg, setLead } = makePool();
    await saveProviderSettings(pg as never, 'ws-1', { hunterApiKey: 'hunter-secret-key-1234', hunterEnabled: true });
    const fetchImpl = vi.fn();
    setLead({ contact_email: 'maya@harborphysio.com' });
    const invalidLocal = vi.fn(async () => ({
      status: 'invalid' as const, roleBased: false, freeEmail: false, reason: 'This looks like a placeholder',
      mxHosts: [], checkedAt: new Date().toISOString(),
    }));
    await expect(verifyLeadMailboxWithHunter(pg as never, {
      accountId: 'acct-1', workspaceId: 'ws-1', userId: 'u1', leadId: 'lead-1',
      fetchImpl: fetchImpl as unknown as typeof fetch, verifyImpl: invalidLocal as never,
    })).rejects.toMatchObject({ status: 422, code: 'OUTREACH_EMAIL_INVALID' });
    setLead({ contact_email: '' });
    await expect(verifyLeadMailboxWithHunter(pg as never, {
      accountId: 'acct-1', workspaceId: 'ws-1', userId: 'u1', leadId: 'lead-1',
      fetchImpl: fetchImpl as unknown as typeof fetch, verifyImpl: invalidLocal as never,
    })).rejects.toMatchObject({ status: 422, code: 'OUTREACH_EMAIL_MISSING' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('stores Listclean keys independently and keeps Hunter settings intact', async () => {
    const { pg } = makePg();
    await saveProviderSettings(pg as never, 'ws-1', { hunterApiKey: 'hunter-secret-key-1234', hunterEnabled: true });
    const saved = await saveProviderSettings(pg as never, 'ws-1', { listcleanApiKey: 'listclean-secret-key-5678', listcleanEnabled: true });
    expect(saved.providers.hunter).toEqual({ configured: true, enabled: true, keyHint: '1234' });
    expect(saved.providers.listclean).toEqual({ configured: true, enabled: true, keyHint: '5678' });
    const stored = (pg.query as ReturnType<typeof vi.fn>).mock.calls.filter((c) => String(c[0]).includes('INSERT INTO workspace_settings')).pop()?.[1]?.[2];
    expect(String(stored)).toContain('apiKeyEnc');
    expect(String(stored)).not.toContain('listclean-secret-key-5678');
    expect(String(stored)).not.toContain('hunter-secret-key-1234');
    const cleared = await saveProviderSettings(pg as never, 'ws-1', { clearListcleanKey: true });
    expect(cleared.providers.listclean).toEqual({ configured: false, enabled: false, keyHint: null });
    expect(cleared.providers.hunter).toEqual({ configured: true, enabled: true, keyHint: '1234' });
    await expect(saveProviderSettings(pg as never, 'ws-1', { listcleanApiKey: 'short' }))
      .rejects.toMatchObject({ status: 422, code: 'ENRICHMENT_KEY_INVALID' });
  });

  it('checks a specific mailbox via Listclean and maps clean, dirty, unknown and errors', async () => {
    const { pg, setLead } = makePool();
    setLead({ contact_email: 'maya@harborphysio.com' });
    await expect(verifyLeadMailboxWithListclean(pg as never, {
      accountId: 'acct-1', workspaceId: 'ws-1', userId: 'u1', leadId: 'lead-1', verifyImpl: localValid as never,
    })).rejects.toMatchObject({ status: 422, code: 'ENRICHMENT_NOT_CONFIGURED' });
    await saveProviderSettings(pg as never, 'ws-1', { listcleanApiKey: 'listclean-secret-key-5678', listcleanEnabled: true });

    const dirtyFetch = vi.fn(async () => new Response(JSON.stringify({ success: 1, data: { status: 'dirty', remarks: 'Email does not exists', disposable: false, role_based: false, mx_found: true, free_email: false } }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    const dirty = await verifyLeadMailboxWithListclean(pg as never, {
      accountId: 'acct-1', workspaceId: 'ws-1', userId: 'u1', leadId: 'lead-1',
      fetchImpl: dirtyFetch as unknown as typeof fetch, verifyImpl: localValid as never,
    });
    expect(dirty.verification).toMatchObject({ provider: 'listclean', status: 'invalid', mailboxStatus: 'dirty', remarks: 'Email does not exists' });
    expect(dirty.verification.reason).toContain('would likely bounce');
    expect(dirty.verification.reason).toContain('Email does not exists');
    const [calledUrl, calledInit] = dirtyFetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(calledUrl).toBe('https://api.listclean.xyz/v1/verify/email/maya%40harborphysio.com');
    expect((calledInit.headers as Record<string, string>)['X-Auth-Token']).toBe('listclean-secret-key-5678');

    const cleanFetch = vi.fn(async () => new Response(JSON.stringify({ success: 1, data: { status: 'clean', remarks: 'Email exists', disposable: false, role_based: false, mx_found: true, free_email: true } }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    const clean = await verifyLeadMailboxWithListclean(pg as never, {
      accountId: 'acct-1', workspaceId: 'ws-1', userId: 'u1', leadId: 'lead-1',
      fetchImpl: cleanFetch as unknown as typeof fetch, verifyImpl: localValid as never,
    });
    expect(clean.verification).toMatchObject({ status: 'valid', freeEmail: true, mailboxStatus: 'clean' });
    expect(clean.verification.reason).toContain('appeared deliverable');
    expect(clean.verification.reason).toContain('free inbox');

    const unknownFetch = vi.fn(async () => new Response(JSON.stringify({ success: 1, data: { status: 'unknown', remarks: 'Catch all domain', mx_found: true } }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    const unknown = await verifyLeadMailboxWithListclean(pg as never, {
      accountId: 'acct-1', workspaceId: 'ws-1', userId: 'u1', leadId: 'lead-1',
      fetchImpl: unknownFetch as unknown as typeof fetch, verifyImpl: localValid as never,
    });
    expect(unknown.verification).toMatchObject({ status: 'unknown', mailboxStatus: 'unknown' });
    expect(unknown.verification.reason).toContain('Treat as risky');
    expect(unknown.verification.reason).toContain('Catch all domain');

    const authFail = vi.fn(async () => new Response('no', { status: 401 }));
    await expect(verifyLeadMailboxWithListclean(pg as never, {
      accountId: 'acct-1', workspaceId: 'ws-1', userId: 'u1', leadId: 'lead-1',
      fetchImpl: authFail as unknown as typeof fetch, verifyImpl: localValid as never,
    })).rejects.toMatchObject({ status: 502, code: 'ENRICHMENT_AUTH_FAILED' });
    const rate = vi.fn(async () => new Response('no', { status: 429 }));
    await expect(verifyLeadMailboxWithListclean(pg as never, {
      accountId: 'acct-1', workspaceId: 'ws-1', userId: 'u1', leadId: 'lead-1',
      fetchImpl: rate as unknown as typeof fetch, verifyImpl: localValid as never,
    })).rejects.toMatchObject({ status: 502, code: 'ENRICHMENT_RATE_LIMITED' });
  });

  it('dispatches mailbox checks to the requested or only enabled provider', async () => {
    const { pg, setLead } = makePool();
    setLead({ contact_email: 'maya@harborphysio.com' });
    await expect(verifyLeadMailbox(pg as never, { accountId: 'acct-1', workspaceId: 'ws-1', userId: 'u1', leadId: 'lead-1', verifyImpl: localValid as never }))
      .rejects.toMatchObject({ status: 422, code: 'ENRICHMENT_NOT_CONFIGURED' });
    await expect(verifyLeadMailbox(pg as never, { accountId: 'acct-1', workspaceId: 'ws-1', userId: 'u1', leadId: 'lead-1', provider: 'other' }))
      .rejects.toMatchObject({ status: 422, code: 'MAILBOX_PROVIDER_INVALID' });
    await saveProviderSettings(pg as never, 'ws-1', { listcleanApiKey: 'listclean-secret-key-5678', listcleanEnabled: true });
    const cleanFetch = vi.fn(async () => new Response(JSON.stringify({ success: 1, data: { status: 'clean', mx_found: true } }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    const auto = await verifyLeadMailbox(pg as never, {
      accountId: 'acct-1', workspaceId: 'ws-1', userId: 'u1', leadId: 'lead-1',
      fetchImpl: cleanFetch as unknown as typeof fetch, verifyImpl: localValid as never,
    });
    expect(auto.verification.provider).toBe('listclean');
    await saveProviderSettings(pg as never, 'ws-1', { hunterApiKey: 'hunter-secret-key-1234', hunterEnabled: true });
    const hunterFetch = vi.fn(async () => new Response(JSON.stringify({ data: { status: 'valid', result: 'deliverable', score: 90 } }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    const hunterDefault = await verifyLeadMailbox(pg as never, {
      accountId: 'acct-1', workspaceId: 'ws-1', userId: 'u1', leadId: 'lead-1',
      fetchImpl: hunterFetch as unknown as typeof fetch, verifyImpl: localValid as never,
    });
    expect(hunterDefault.verification.provider).toBe('hunter');
    const explicitListclean = await verifyLeadMailbox(pg as never, {
      accountId: 'acct-1', workspaceId: 'ws-1', userId: 'u1', leadId: 'lead-1', provider: 'listclean',
      fetchImpl: cleanFetch as unknown as typeof fetch, verifyImpl: localValid as never,
    });
    expect(explicitListclean.verification.provider).toBe('listclean');
  });

  it('bulk-cleans unsent leads with Listclean, updating statuses and skipping local-invalid without credits', async () => {
    const settings = new Map<string, unknown>();
    const calls: Array<{ sql: string; params: unknown[] }> = [];
    const pg = {
      query: vi.fn(async (sql: string, params: unknown[] = []) => {
        calls.push({ sql, params });
        if (sql.includes('FROM workspace_settings WHERE workspace_id')) {
          const v = settings.get(String(params[1]));
          return { rows: v === undefined ? [] : [{ value: v }] };
        }
        if (sql.includes('INSERT INTO workspace_settings')) {
          settings.set(String(params[1]), JSON.parse(String(params[2])));
          return { rows: [] };
        }
        if (sql.includes('SELECT id, campaign_id, contact_email FROM outreach_leads')) {
          return { rows: [
            { id: 'l1', campaign_id: 'camp-1', contact_email: 'maya@harborphysio.com' },
            { id: 'l2', campaign_id: 'camp-1', contact_email: 'you@yourcompany.com' },
            { id: 'l3', campaign_id: 'camp-1', contact_email: 'info@harborphysio.com' },
          ] };
        }
        return { rows: [] };
      }),
    };
    await expect(cleanUnsentLeadsWithListclean(pg as never, { accountId: 'acct-1', workspaceId: 'ws-1', userId: 'u1' }))
      .rejects.toMatchObject({ status: 422, code: 'ENRICHMENT_NOT_CONFIGURED' });
    await saveProviderSettings(pg as never, 'ws-1', { listcleanApiKey: 'listclean-secret-key-5678', listcleanEnabled: true });
    const fetchImpl = vi.fn(async (input: string | URL) => {
      const url = String(input);
      if (url.includes('maya%40')) return new Response(JSON.stringify({ success: 1, data: { status: 'clean', mx_found: true } }), { status: 200 });
      return new Response(JSON.stringify({ success: 1, data: { status: 'dirty', remarks: 'Email does not exists', mx_found: true } }), { status: 200 });
    });
    const verifyImpl = vi.fn(async (email: string) => email === 'you@yourcompany.com'
      ? { status: 'invalid' as const, roleBased: false, freeEmail: false, reason: 'This looks like a placeholder', mxHosts: [], checkedAt: new Date().toISOString() }
      : { status: 'valid' as const, roleBased: false, freeEmail: false, reason: 'Mail server found', mxHosts: ['mx.example'], checkedAt: new Date().toISOString() });
    const res = await cleanUnsentLeadsWithListclean(pg as never, {
      accountId: 'acct-1', workspaceId: 'ws-1', userId: 'u1', limit: 10,
      fetchImpl: fetchImpl as unknown as typeof fetch, verifyImpl: verifyImpl as never,
    });
    expect(res).toMatchObject({ processed: 3, valid: 1, invalid: 2, role_based: 0, unknown: 0 });
    expect(res.results.map((r) => r.email)).toEqual(['maya@harborphysio.com', 'you@yourcompany.com', 'info@harborphysio.com']);
    expect(fetchImpl).toHaveBeenCalledTimes(2); // placeholder never spent Listclean credit
    const updates = calls.filter((c) => c.sql.includes('UPDATE outreach_leads SET email_status'));
    expect(updates).toHaveLength(3);
    expect(updates.some((u) => u.sql.includes("email_status = 'invalid'") && String(u.params[1]).includes('placeholder'))).toBe(true);
    expect(calls.some((c) => c.sql.includes('provider.listclean_cleaned'))).toBe(true);
  });

  it('starts and completes an async Listclean batch job for up to 3000 leads', async () => {
    const settings = new Map<string, unknown>();
    let job: Record<string, unknown> | null = null;
    const leadUpdates: Array<{ email: string; status: string }> = [];
    const pg = {
      query: vi.fn(async (sql: string, params: unknown[] = []) => {
        if (sql.includes('FROM workspace_settings WHERE workspace_id')) {
          const v = settings.get(String(params[1]));
          return { rows: v === undefined ? [] : [{ value: v }] };
        }
        if (sql.includes('INSERT INTO workspace_settings')) {
          settings.set(String(params[1]), JSON.parse(String(params[2])));
          return { rows: [] };
        }
        if (sql.includes('INSERT INTO outreach_provider_jobs')) {
          job = {
            id: 'job-1', account_id: 'acct-1', workspace_id: 'ws-1', provider: 'listclean', kind: 'bulk_clean',
            campaign_id: null, status: 'submitted', external_id: null, email_count: params[4],
            lead_ids: JSON.parse(String(params[5])), emails: JSON.parse(String(params[6])), summary: {}, error: null,
            created_at: new Date().toISOString(), updated_at: new Date().toISOString(), completed_at: null,
          };
          return { rows: [job] };
        }
        if (sql.includes('UPDATE outreach_provider_jobs')) {
          if (sql.includes("status = 'processing', external_id")) job = { ...job!, status: 'processing', external_id: String(params[1]) };
          else if (sql.includes("SET status = 'completed', summary = $2::jsonb, error = NULL")) job = { ...job!, status: 'completed', summary: JSON.parse(String(params[1])), completed_at: new Date().toISOString() };
          else if (sql.includes("SET status = 'processing', updated_at")) job = { ...job!, status: 'processing' };
          return { rows: [job] };
        }
        if (sql.includes('SELECT * FROM outreach_provider_jobs')) return { rows: job ? [job] : [] };
        if (sql.includes('SELECT id, contact_email FROM outreach_leads')) return { rows: [{ id: 'l1', contact_email: 'a@x.example' }, { id: 'l2', contact_email: 'b@x.example' }] };
        if (sql.includes('UPDATE outreach_leads SET email_status')) { leadUpdates.push({ email: String(params[0]), status: String(params[1]) }); return { rows: [] }; }
        return { rows: [] };
      }),
    };
    await expect(startListcleanBatchClean(pg as never, { accountId: 'acct-1', workspaceId: 'ws-1', userId: 'u1' }))
      .rejects.toMatchObject({ status: 422, code: 'ENRICHMENT_NOT_CONFIGURED' });
    await saveProviderSettings(pg as never, 'ws-1', { listcleanApiKey: 'listclean-secret-key-5678', listcleanEnabled: true });
    const fetchImpl = vi.fn(async (input: string | URL) => {
      const url = String(input);
      if (url.includes('/verify/email/batch')) return new Response(JSON.stringify({ success: 1, data: { list_id: 123 } }), { status: 200 });
      if (url.includes('/lists/123')) return new Response(JSON.stringify({ success: 1, data: [{ list_id: 123, status: 'COMPLETED' }] }), { status: 200 });
      if (url.includes('/downloads/json/123/clean')) return new Response(JSON.stringify({ data: [{ email: 'a@x.example' }] }), { status: 200 });
      if (url.includes('/downloads/json/123/dirty')) return new Response(JSON.stringify({ data: [{ email: 'b@x.example' }] }), { status: 200 });
      if (url.includes('/downloads/json/123/unknown')) return new Response(JSON.stringify({ data: [] }), { status: 200 });
      return new Response('{}', { status: 404 });
    });
    const started = await startListcleanBatchClean(pg as never, { accountId: 'acct-1', workspaceId: 'ws-1', userId: 'u1', limit: 3000, fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(started).toMatchObject({ status: 'processing', externalId: '123', emailCount: 2 });
    const batchCall = fetchImpl.mock.calls.find((c) => String(c[0]).includes('/verify/email/batch'));
    expect(String((batchCall?.[1] as RequestInit | undefined)?.body)).toContain('a@x.example');
    const done = await pollListcleanBatchJob(pg as never, { accountId: 'acct-1', workspaceId: 'ws-1', jobId: 'job-1', fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(done.status).toBe('completed');
    expect(done.summary).toMatchObject({ total: 2, valid: 1, invalid: 1, unknown: 0, matchedLeads: 2 });
    expect(leadUpdates).toHaveLength(2);
    const summary = await processPendingListcleanJobs(pg as never, { limit: 5 });
    expect(summary).toEqual({ checked: 0, completed: 0 });
  });

  it('maps Hunter errors clearly', async () => {
    const { pg } = makePool();
    await saveProviderSettings(pg as never, 'ws-1', { hunterApiKey: 'hunter-secret-key-1234', hunterEnabled: true });
    const authFail = vi.fn(async () => new Response('no', { status: 401 }));
    await expect(enrichLeadFromHunter(pg as never, { accountId: 'acct-1', workspaceId: 'ws-1', userId: 'u1', leadId: 'lead-1', fetchImpl: authFail as unknown as typeof fetch }))
      .rejects.toMatchObject({ status: 502, code: 'ENRICHMENT_AUTH_FAILED' });
    const rate = vi.fn(async () => new Response('no', { status: 429 }));
    await expect(enrichLeadFromHunter(pg as never, { accountId: 'acct-1', workspaceId: 'ws-1', userId: 'u1', leadId: 'lead-1', fetchImpl: rate as unknown as typeof fetch }))
      .rejects.toMatchObject({ status: 502, code: 'ENRICHMENT_RATE_LIMITED' });
    await expect(enrichLeadFromHunter(pg as never, { accountId: 'acct-1', workspaceId: 'ws-1', userId: 'u1', leadId: 'missing' }))
      .rejects.toBeInstanceOf(EnrichmentError);
  });
});

function makePool() {
  return makePg();
}
