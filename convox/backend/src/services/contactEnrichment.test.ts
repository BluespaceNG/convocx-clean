import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../utils/crypto', () => ({
  encrypt: (s: string) => `enc:${Buffer.from(s).toString('base64')}`,
  decrypt: (s: string) => Buffer.from(String(s).slice(4), 'base64').toString('utf8'),
}));

import { getProviderStatus, saveProviderSettings, enrichLeadFromHunter, verifyLeadMailboxWithHunter, EnrichmentError } from './contactEnrichment';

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
