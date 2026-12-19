/**
 * Free public lead discovery via OpenStreetMap.
 *
 * Geocodes a location with Nominatim and queries Overpass for named local
 * businesses with a public website or email. No scraping of private or
 * restricted directories and no API key required. Data © OpenStreetMap
 * contributors (ODbL); callers should keep search volume modest.
 */
export interface DiscoveredBusiness {
  companyName: string;
  websiteUrl: string | null;
  domain: string | null;
  contactEmail: string | null;
  location: string | null;
  industry: string | null;
  source: 'osm';
  sourceRef: string;
  phone: string | null;
}

export interface DiscoveryResult {
  query: string;
  location: string;
  radiusKm: number;
  candidates: DiscoveredBusiness[];
  attribution: string;
}

export class LeadDiscoveryError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'LeadDiscoveryError';
    this.status = status;
    this.code = code;
  }
}

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/i;

function normalizeWebsite(raw: unknown): { websiteUrl: string | null; domain: string | null } {
  const value = String(raw ?? '').trim();
  if (!value) return { websiteUrl: null, domain: null };
  const withScheme = /^https?:\/\//i.test(value) ? value : `https://${value.replace(/^\/+/, '')}`;
  try {
    const url = new URL(withScheme);
    const host = url.hostname.replace(/^www\./i, '').toLowerCase();
    if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(host)) return { websiteUrl: null, domain: null };
    return { websiteUrl: url.toString().replace(/\/$/, ''), domain: host };
  } catch {
    return { websiteUrl: null, domain: null };
  }
}

function emailDomain(email: string | null): string | null {
  if (!email) return null;
  const domain = email.split('@')[1]?.trim().toLowerCase().replace(/^www\./, '') ?? '';
  return /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(domain) ? domain : null;
}

function titleize(raw: string): string {
  return raw.replace(/[_:]/g, ' ').replace(/\s+/g, ' ').trim().replace(/\b\w/g, (c) => c.toUpperCase());
}

interface OverpassElement {
  type?: string; id?: number;
  tags?: Record<string, string>;
}

export async function discoverBusinesses(
  input: { query: string; location: string; radiusKm?: number; limit?: number },
  opts: { fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): Promise<DiscoveryResult> {
  const query = String(input.query ?? '').trim().slice(0, 120);
  const location = String(input.location ?? '').trim().slice(0, 160);
  const radiusKm = Math.max(1, Math.min(50, Math.round(Number(input.radiusKm) || 10)));
  const limit = Math.max(1, Math.min(40, Math.round(Number(input.limit) || 20)));
  if (query.length < 2) throw new LeadDiscoveryError(422, 'DISCOVERY_QUERY_REQUIRED', 'Enter a business type or keyword (for example dentists or accountants).');
  if (location.length < 2) throw new LeadDiscoveryError(422, 'DISCOVERY_LOCATION_REQUIRED', 'Enter a city, area or postcode to search around.');
  const fetchImpl = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 20_000;
  const headers = { 'User-Agent': 'ConvoCX-Growth/1.0 (support@bluespace.ng)', Accept: 'application/json' };

  let geoRes: Response;
  try {
    geoRes = await fetchImpl(
      `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=${encodeURIComponent(`${query} ${location}`)}`,
      { headers, signal: AbortSignal.timeout(timeoutMs) },
    );
  } catch (err: unknown) {
    throw new LeadDiscoveryError(502, 'DISCOVERY_UNAVAILABLE', `Could not reach OpenStreetMap location search: ${err instanceof Error ? err.message : 'network error'}`);
  }
  if (!geoRes.ok) throw new LeadDiscoveryError(502, 'DISCOVERY_UNAVAILABLE', `OpenStreetMap location search returned HTTP ${geoRes.status}.`);
  let geoBody: Array<{ lat?: string; lon?: string; display_name?: string }>;
  try { geoBody = await geoRes.json() as Array<{ lat?: string; lon?: string; display_name?: string }>; } catch { geoBody = []; }
  let lat = Number(geoBody[0]?.lat);
  let lon = Number(geoBody[0]?.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    // Retry with location only (helps when query is a category like "dentist").
    try {
      const locRes = await fetchImpl(
        `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=${encodeURIComponent(location)}`,
        { headers, signal: AbortSignal.timeout(timeoutMs) },
      );
      if (locRes.ok) {
        const locBody = await locRes.json() as Array<{ lat?: string; lon?: string }>;
        lat = Number(locBody[0]?.lat);
        lon = Number(locBody[0]?.lon);
      }
    } catch { /* handled below */ }
  }
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    throw new LeadDiscoveryError(422, 'DISCOVERY_LOCATION_NOT_FOUND', 'Could not find that location. Try a city, area or postcode.');
  }

  const safeQuery = query.replace(/"/g, '').replace(/[^\w\s-]/g, ' ').trim();
  const around = `(around:${radiusKm * 1000},${lat},${lon})`;
  const overpassQuery = `[out:json][timeout:20];
(
  nwr["name"]["shop"]${around};
  nwr["name"]["office"]${around};
  nwr["name"]["amenity"]${around};
  nwr["name"]["healthcare"]${around};
  nwr["name"]["craft"]${around};
  nwr["name"]["tourism"]${around};
);
out tags center ${Math.min(300, Math.max(limit * 4, 40))};`;

  let opRes: Response;
  try {
    opRes = await fetchImpl('https://overpass-api.de/api/interpreter', {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `data=${encodeURIComponent(overpassQuery)}`,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err: unknown) {
    throw new LeadDiscoveryError(502, 'DISCOVERY_UNAVAILABLE', `Could not reach OpenStreetMap business search: ${err instanceof Error ? err.message : 'network error'}`);
  }
  if (!opRes.ok) throw new LeadDiscoveryError(502, 'DISCOVERY_UNAVAILABLE', `OpenStreetMap business search returned HTTP ${opRes.status}.`);
  let elements: OverpassElement[] = [];
  try {
    const body = await opRes.json() as { elements?: OverpassElement[] };
    elements = Array.isArray(body.elements) ? body.elements : [];
  } catch {
    throw new LeadDiscoveryError(502, 'DISCOVERY_INVALID_RESPONSE', 'OpenStreetMap returned an invalid response.');
  }

  const qWords = safeQuery.toLowerCase().split(/\s+/).filter(Boolean);
  const seen = new Set<string>();
  const candidates: DiscoveredBusiness[] = [];
  for (const el of elements) {
    const tags = el.tags ?? {};
    const name = String(tags.name ?? '').trim();
    if (!name) continue;
    const website = normalizeWebsite(tags.website ?? tags['contact:website'] ?? tags.url ?? tags['contact:url'] ?? '');
    const rawEmail = String(tags.email ?? tags['contact:email'] ?? '').trim().toLowerCase();
    const contactEmail = rawEmail && EMAIL_RE.test(rawEmail) ? rawEmail : null;
    if (!website.websiteUrl && !contactEmail) continue;
    const category = tags.shop || tags.office || tags.amenity || tags.healthcare || tags.craft || tags.tourism || '';
    // Keep results relevant when the user typed a category, but tolerate OSM
    // category naming differences. If the category matches the query, include
    // otherwise still include nearby businesses with a website/email.
    const domain = website.domain ?? emailDomain(contactEmail);
    const key = contactEmail ?? domain ?? `${name.toLowerCase()}|${tags['addr:street'] ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const address = [
      [tags['addr:housenumber'], tags['addr:street']].filter(Boolean).join(' '),
      tags['addr:city'] || tags['addr:town'] || tags['addr:village'] || '',
      tags['addr:state'] || '',
    ].filter((s) => s && String(s).trim()).join(', ');
    const candidate: DiscoveredBusiness = {
      companyName: name.slice(0, 255),
      websiteUrl: website.websiteUrl,
      domain,
      contactEmail,
      location: (address || location).slice(0, 255),
      industry: category ? titleize(category).slice(0, 120) : (qWords.length ? titleize(safeQuery).slice(0, 120) : null),
      source: 'osm',
      sourceRef: `OpenStreetMap ${el.type ?? 'node'}/${el.id ?? ''}`.slice(0, 500),
      phone: tags.phone || tags['contact:phone'] || null,
    };
    candidates.push(candidate);
    if (candidates.length >= limit) break;
  }
  return {
    query, location, radiusKm, candidates,
    attribution: 'Business data © OpenStreetMap contributors (ODbL). Search uses free public Nominatim and Overpass APIs; keep searches modest.',
  };
}
