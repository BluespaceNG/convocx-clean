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
});
