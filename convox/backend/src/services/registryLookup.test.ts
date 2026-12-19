import { describe, it, expect, vi } from 'vitest';
import { deepRegistrySearch, buildRegistryLinks, RegistryLookupError } from './registryLookup';

describe('registry deep search', () => {
  it('returns official links and cost notes without an API key', async () => {
    const res = await deepRegistrySearch('Harbor Physio', { apiKey: '' });
    expect(res.configured).toBe(false);
    expect(res.matches).toEqual([]);
    expect(res.links.find((l) => l.key === 'cac')?.url).toContain('search.cac.gov.ng');
    expect(res.links.find((l) => l.key === 'uk')?.url.toLowerCase()).toContain('harbor%20physio');
    expect(res.notes.join(' ')).toMatch(/COMPANIES_HOUSE_API_KEY/);
    expect(buildRegistryLinks('Acme').find((l) => l.key === 'sec')?.url).toContain('sec.gov');
  });

  it('searches Companies House and loads officers when the free key is configured', async () => {
    const fetchImpl = vi.fn(async (input: string | URL) => {
      const url = String(input);
      if (url.includes('/search/companies')) {
        return new Response(JSON.stringify({ items: [{ title: 'HARBOR PHYSIO LTD', company_number: '12345678', company_status: 'active', company_type: 'ltd', address_snippet: '1 High St, London', date_of_creation: '2020-01-02' }] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.includes('/company/12345678/officers')) {
        return new Response(JSON.stringify({ items: [{ name: 'OKAFOR, Ada', officer_role: 'director', appointed_on: '2020-01-02', occupation: 'Physiotherapist' }] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response('{}', { status: 404 });
    });
    const res = await deepRegistrySearch('Harbor Physio', { apiKey: 'test-key', fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(res.configured).toBe(true);
    expect(res.matches[0]).toMatchObject({ name: 'HARBOR PHYSIO LTD', number: '12345678', status: 'active' });
    expect(res.matches[0].officers[0]).toMatchObject({ name: 'OKAFOR, Ada', role: 'director', occupation: 'Physiotherapist' });
    expect(String(fetchImpl.mock.calls[0][0])).toContain('items_per_page=3');
  });

  it('maps auth and network failures to clear registry errors', async () => {
    const authFail = vi.fn(async () => new Response('no', { status: 401 }));
    await expect(deepRegistrySearch('X', { apiKey: 'bad', fetchImpl: authFail as unknown as typeof fetch }))
      .rejects.toMatchObject({ status: 502, code: 'REGISTRY_AUTH_FAILED' });
    const netFail = vi.fn(async () => { throw new Error('connection refused'); });
    await expect(deepRegistrySearch('X', { apiKey: 'k', fetchImpl: netFail as unknown as typeof fetch }))
      .rejects.toBeInstanceOf(RegistryLookupError);
    await expect(deepRegistrySearch('   ', { apiKey: 'k' })).rejects.toMatchObject({ status: 422, code: 'REGISTRY_QUERY_REQUIRED' });
  });
});
