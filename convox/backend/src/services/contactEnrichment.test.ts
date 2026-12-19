import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../utils/crypto', () => ({
  encrypt: (s: string) => `enc:${Buffer.from(s).toString('base64')}`,
  decrypt: (s: string) => Buffer.from(String(s).slice(4), 'base64').toString('utf8'),
}));

import { getProviderStatus, saveProviderSettings, enrichLeadFromHunter, EnrichmentError } from './contactEnrichment';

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
