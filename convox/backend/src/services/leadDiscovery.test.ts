import { describe, it, expect, vi } from 'vitest';
import { discoverBusinesses, LeadDiscoveryError } from './leadDiscovery';

describe('OpenStreetMap lead discovery', () => {
  it('geocodes and maps businesses with websites or emails', async () => {
    const fetchImpl = vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('nominatim.openstreetmap.org')) {
        return new Response(JSON.stringify([{ lat: '6.5244', lon: '3.3792', display_name: 'Lagos, Nigeria' }]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.includes('overpass.openstreetmap.fr')) {
        expect(String(init?.body)).toContain('around');
        return new Response(JSON.stringify({ elements: [
          { type: 'node', id: 1, tags: { name: 'BrightSmile Dental', shop: 'dentist', website: 'https://brightsmile.example/', 'addr:street': '12 Awolowo Rd', 'addr:city': 'Lagos' } },
          { type: 'way', id: 2, tags: { name: 'Harbor Dental', shop: 'dentist', email: 'hello@harborphysio.example', phone: '+2348011111111', 'addr:city': 'Lagos' } },
          { type: 'node', id: 5, tags: { name: 'Lagos Bank', shop: 'bank', website: 'https://bank.example/' } },
          { type: 'node', id: 3, tags: { name: 'No Contact Shop', shop: 'clothing' } },
          { type: 'node', id: 4, tags: { name: 'BrightSmile Dental', shop: 'dentist', website: 'https://brightsmile.example/' } },
        ] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response('{}', { status: 404 });
    });
    const res = await discoverBusinesses({ query: 'dentists', location: 'Lagos', radiusKm: 5, limit: 10 }, { fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(res.candidates).toHaveLength(2);
    expect(res.candidates[0]).toMatchObject({ companyName: 'BrightSmile Dental', domain: 'brightsmile.example', industry: 'Dentist', source: 'osm' });
    expect(res.candidates[0].location).toContain('12 Awolowo Rd');
    expect(res.candidates[1]).toMatchObject({ companyName: 'Harbor Dental', contactEmail: 'hello@harborphysio.example', domain: 'harborphysio.example', phone: '+2348011111111' });
    expect(res.candidates.some((c) => c.companyName === 'Lagos Bank')).toBe(false);
    expect(res.provider).toBe('osm');
    expect(res.attribution).toContain('OpenStreetMap');
    expect(String(fetchImpl.mock.calls[0][0])).toContain('nominatim.openstreetmap.org/search');
  });

  it('falls back to location-only geocode and maps errors clearly', async () => {
    const fetchImpl = vi.fn(async (input: string | URL) => {
      const url = String(input);
      if (url.includes('nominatim.openstreetmap.org')) {
        if (url.includes('dentists')) return new Response(JSON.stringify([]), { status: 200 });
        return new Response(JSON.stringify([{ lat: '6.5', lon: '3.3' }]), { status: 200 });
      }
      return new Response(JSON.stringify({ elements: [] }), { status: 200 });
    });
    const res = await discoverBusinesses({ query: 'dentists', location: 'Lagos' }, { fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(res.candidates).toEqual([]);
    await expect(discoverBusinesses({ query: '', location: 'Lagos' }, { fetchImpl: fetchImpl as unknown as typeof fetch }))
      .rejects.toMatchObject({ status: 422, code: 'DISCOVERY_QUERY_REQUIRED' });
    const noLoc = vi.fn(async () => new Response(JSON.stringify([]), { status: 200 }));
    await expect(discoverBusinesses({ query: 'dentists', location: 'Atlantis' }, { fetchImpl: noLoc as unknown as typeof fetch }))
      .rejects.toMatchObject({ status: 422, code: 'DISCOVERY_LOCATION_NOT_FOUND' });
    const down = vi.fn(async () => { throw new Error('network down'); });
    await expect(discoverBusinesses({ query: 'dentists', location: 'Lagos' }, { fetchImpl: down as unknown as typeof fetch }))
      .rejects.toBeInstanceOf(LeadDiscoveryError);
  });

  it('uses Google Places when configured and maps website businesses', async () => {
    const oldKey = process.env.GOOGLE_PLACES_API_KEY;
    delete process.env.GOOGLE_PLACES_API_KEY;
    const noKeyFetch = vi.fn();
    await expect(discoverBusinesses({ query: 'dentists', location: 'Lagos', provider: 'google_places' }, { fetchImpl: noKeyFetch as unknown as typeof fetch }))
      .rejects.toMatchObject({ status: 422, code: 'DISCOVERY_PROVIDER_NOT_CONFIGURED' });
    process.env.GOOGLE_PLACES_API_KEY = 'test-places-key';
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ places: [
      { id: 'p1', displayName: { text: 'BrightSmile Dental' }, websiteUri: 'https://brightsmile.example/', formattedAddress: '12 Awolowo Rd, Lagos', primaryTypeDisplayName: { text: 'Dentist' }, nationalPhoneNumber: '+2348011111111' },
      { id: 'p2', displayName: { text: 'No Website Clinic' }, formattedAddress: 'Lagos' },
      { id: 'p3', displayName: { text: 'Duplicate Dental' }, websiteUri: 'https://brightsmile.example/' },
    ] }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    try {
      const res = await discoverBusinesses({ query: 'dentists', location: 'Lagos', provider: 'google_places', limit: 5 }, { fetchImpl: fetchImpl as unknown as typeof fetch });
      expect(res.provider).toBe('google_places');
      expect(res.candidates).toHaveLength(1);
      expect(res.candidates[0]).toMatchObject({ companyName: 'BrightSmile Dental', domain: 'brightsmile.example', source: 'google_places', industry: 'Dentist' });
      const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
      expect(url).toBe('https://places.googleapis.com/v1/places:searchText');
      expect((init.headers as Record<string, string>)['X-Goog-Api-Key']).toBe('test-places-key');
    } finally {
      if (oldKey === undefined) delete process.env.GOOGLE_PLACES_API_KEY; else process.env.GOOGLE_PLACES_API_KEY = oldKey;
    }
  });

  it('maps Foursquare Places results with websites', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ results: [
      { fsq_id: 'fsq-1', name: 'BrightSmile Dental', website: 'https://brightsmile.example/', tel: '+2348011111111', location: { formatted_address: '12 Awolowo Rd, Lagos' }, categories: [{ name: 'Dentist' }] },
      { fsq_id: 'fsq-2', name: 'No Site Shop', location: { formatted_address: 'Lagos' }, categories: [{ name: 'Shop' }] },
    ] }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    const res = await discoverBusinesses({ query: 'dentists', location: 'Lagos', provider: 'foursquare' }, { fetchImpl: fetchImpl as unknown as typeof fetch, apiKey: 'fsq-key' });
    expect(res.provider).toBe('foursquare');
    expect(res.candidates).toHaveLength(1);
    expect(res.candidates[0]).toMatchObject({ companyName: 'BrightSmile Dental', domain: 'brightsmile.example', source: 'foursquare', industry: 'Dentist' });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain('api.foursquare.com/v3/places/search');
    expect((init.headers as Record<string, string>).Authorization).toBe('fsq-key');
  });

  it('maps Apollo organization search results', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ organizations: [
      { id: 'org-1', name: 'Acme Email Services', website_url: 'https://acme.example/', industry: 'Marketing', raw_address: 'Lagos, Nigeria', phone: '+2348011111111' },
      { id: 'org-2', name: 'No Domain Co' },
    ] }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    const res = await discoverBusinesses({ query: 'email agency', location: 'Lagos', provider: 'apollo' }, { fetchImpl: fetchImpl as unknown as typeof fetch, apiKey: 'apollo-key' });
    expect(res.provider).toBe('apollo');
    expect(res.candidates).toHaveLength(1);
    expect(res.candidates[0]).toMatchObject({ companyName: 'Acme Email Services', domain: 'acme.example', source: 'apollo', industry: 'Marketing' });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain('api.apollo.io/api/v1/organizations/search');
    expect((init.headers as Record<string, string>)['X-Api-Key']).toBe('apollo-key');
  });

  it('maps Brave web results and filters directory hosts', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ web: { results: [
      { title: 'BrightSmile Dental | Dentists in Lagos', url: 'https://brightsmile.example/contact' },
      { title: 'BrightSmile on Yelp', url: 'https://www.yelp.com/biz/brightsmile' },
      { title: 'BrightSmile Dental', url: 'https://brightsmile.example/' },
    ] } }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    const res = await discoverBusinesses({ query: 'dentists', location: 'Lagos', provider: 'brave_search' }, { fetchImpl: fetchImpl as unknown as typeof fetch, apiKey: 'brave-key' });
    expect(res.provider).toBe('brave_search');
    expect(res.candidates).toHaveLength(1);
    expect(res.candidates[0]).toMatchObject({ companyName: 'BrightSmile Dental', domain: 'brightsmile.example', source: 'brave_search' });
  });

  it('maps Companies House advanced search companies without inventing a website', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ items: [
      { company_name: 'HARBOR PHYSIO LTD', company_number: '12345678', company_status: 'active', date_of_creation: '2020-01-02', sic_codes: ['86900'], registered_office_address: { premises: '1', address_line_1: 'High St', locality: 'London', postal_code: 'SW1A 1AA' } },
    ] }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    const res = await discoverBusinesses({ query: 'physio', location: 'London', provider: 'companies_house' }, { fetchImpl: fetchImpl as unknown as typeof fetch, apiKey: 'ch-key' });
    expect(res.provider).toBe('companies_house');
    expect(res.candidates[0]).toMatchObject({ companyName: 'HARBOR PHYSIO LTD', websiteUrl: null, domain: null, source: 'companies_house', sourceRef: 'companies-house:12345678' });
    expect(res.candidates[0].location).toContain('London');
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain('/advanced-search/companies');
    expect(String((init.headers as Record<string, string>).Authorization)).toMatch(/^Basic /);
  });
});
