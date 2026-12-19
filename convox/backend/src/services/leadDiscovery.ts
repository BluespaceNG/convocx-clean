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
  source: 'osm' | 'google_places';
  sourceRef: string;
  phone: string | null;
}

export interface DiscoveryResult {
  provider: 'osm' | 'google_places';
  query: string;
  location: string;
  radiusKm: number;
  candidates: DiscoveredBusiness[];
  attribution: string;
}

export function googlePlacesConfigured(): boolean {
  return Boolean(process.env.GOOGLE_PLACES_API_KEY?.trim());
}

async function discoverGooglePlaces(
  input: { query: string; location: string; limit?: number },
  opts: { fetchImpl?: typeof fetch; timeoutMs?: number },
): Promise<DiscoveryResult> {
  const apiKey = process.env.GOOGLE_PLACES_API_KEY?.trim() ?? '';
  if (!apiKey) {
    throw new LeadDiscoveryError(422, 'DISCOVERY_PROVIDER_NOT_CONFIGURED', 'Google Places discovery needs GOOGLE_PLACES_API_KEY on the server. Use OpenStreetMap or add the key.');
  }
  const fetchImpl = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 20_000;
  let res: Response;
  try {
    res = await fetchImpl('https://places.googleapis.com/v1/places:searchText', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': apiKey,
        'X-Goog-FieldMask': 'places.id,places.displayName,places.websiteUri,places.formattedAddress,places.primaryTypeDisplayName,places.types,places.nationalPhoneNumber',
      },
      body: JSON.stringify({ textQuery: `${input.query} in ${input.location}`, maxResultCount: input.limit ?? 20, languageCode: 'en' }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err: unknown) {
    throw new LeadDiscoveryError(502, 'DISCOVERY_UNAVAILABLE', `Could not reach Google Places: ${err instanceof Error ? err.message : 'network error'}`);
  }
  if (res.status === 401 || res.status === 403) {
    throw new LeadDiscoveryError(422, 'DISCOVERY_AUTH_FAILED', 'Google Places rejected the API key or it lacks Places API access.');
  }
  if (!res.ok) throw new LeadDiscoveryError(502, 'DISCOVERY_UNAVAILABLE', `Google Places returned HTTP ${res.status}.`);
  interface GooglePlace {
    id?: string;
    displayName?: { text?: string };
    websiteUri?: string;
    formattedAddress?: string;
    primaryTypeDisplayName?: { text?: string };
    types?: string[];
    nationalPhoneNumber?: string;
  }
  let body: { places?: GooglePlace[] };
  try { body = await res.json() as { places?: GooglePlace[] }; } catch {
    throw new LeadDiscoveryError(502, 'DISCOVERY_INVALID_RESPONSE', 'Google Places returned an invalid response.');
  }
  const seen = new Set<string>();
  const candidates: DiscoveredBusiness[] = [];
  for (const place of body.places ?? []) {
    const name = String(place.displayName?.text ?? '').trim();
    if (!name) continue;
    const website = normalizeWebsite(place.websiteUri);
    if (!website.websiteUrl || !website.domain) continue;
    if (seen.has(website.domain)) continue;
    seen.add(website.domain);
    candidates.push({
      companyName: name.slice(0, 255),
      websiteUrl: website.websiteUrl,
      domain: website.domain,
      contactEmail: null,
      location: (place.formattedAddress ?? input.location).slice(0, 255),
      industry: (place.primaryTypeDisplayName?.text ?? place.types?.[0] ?? input.query).slice(0, 120),
      source: 'google_places',
      sourceRef: `google:${place.id ?? ''}`.slice(0, 500),
      phone: place.nationalPhoneNumber ?? null,
    });
    if (candidates.length >= (input.limit ?? 20)) break;
  }
  return {
    provider: 'google_places', query: input.query, location: input.location, radiusKm: 0, candidates,
    attribution: 'Business data from Google Places API. Google terms and billing apply.',
  };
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
  input: { query: string; location: string; radiusKm?: number; limit?: number; provider?: 'osm' | 'google_places' },
  opts: { fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): Promise<DiscoveryResult> {
  const query = String(input.query ?? '').trim().slice(0, 120);
  const location = String(input.location ?? '').trim().slice(0, 160);
  const radiusKm = Math.max(1, Math.min(50, Math.round(Number(input.radiusKm) || 10)));
  const limit = Math.max(1, Math.min(40, Math.round(Number(input.limit) || 20)));
  if (query.length < 2) throw new LeadDiscoveryError(422, 'DISCOVERY_QUERY_REQUIRED', 'Enter a business type or keyword (for example dentists or accountants).');
  if (location.length < 2) throw new LeadDiscoveryError(422, 'DISCOVERY_LOCATION_REQUIRED', 'Enter a city, area or postcode to search around.');
  if (input.provider === 'google_places') return discoverGooglePlaces({ query, location, limit }, opts);
  const fetchImpl = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 20_000;
  const headers = { 'User-Agent': 'ConvoCX-Growth/1.0 (support@bluespace.ng)', Accept: 'application/json' };

  const geocode = async (q: string): Promise<{ lat: number; lon: number } | null> => {
    let res: Response;
    try {
      res = await fetchImpl(
        `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=${encodeURIComponent(q)}`,
        { headers, signal: AbortSignal.timeout(timeoutMs) },
      );
    } catch (err: unknown) {
      throw new LeadDiscoveryError(502, 'DISCOVERY_UNAVAILABLE', `Could not reach OpenStreetMap location search: ${err instanceof Error ? err.message : 'network error'}`);
    }
    if (!res.ok) throw new LeadDiscoveryError(502, 'DISCOVERY_UNAVAILABLE', `OpenStreetMap location search returned HTTP ${res.status}.`);
    let body: Array<{ lat?: string; lon?: string }>;
    try { body = await res.json() as Array<{ lat?: string; lon?: string }>; } catch { body = []; }
    const lat = Number(body[0]?.lat);
    const lon = Number(body[0]?.lon);
    return Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon } : null;
  };
  let point = await geocode(location);
  if (!point) point = await geocode(`${query} ${location}`);
  if (!point) {
    throw new LeadDiscoveryError(422, 'DISCOVERY_LOCATION_NOT_FOUND', 'Could not find that location. Try a city, area or postcode.');
  }
  const { lat, lon } = point;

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

  const endpoints = [
    'https://overpass.openstreetmap.fr/api/interpreter',
    'https://overpass.osm.ch/api/interpreter',
    'https://overpass-api.de/api/interpreter',
  ];
  let opRes: Response | null = null;
  let lastError = '';
  for (const endpoint of endpoints) {
    try {
      const attempt = await fetchImpl(endpoint, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: `data=${encodeURIComponent(overpassQuery)}`,
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (attempt.ok) { opRes = attempt; break; }
      lastError = `HTTP ${attempt.status}`;
    } catch (err: unknown) {
      lastError = err instanceof Error ? err.message : 'network error';
    }
  }
  if (!opRes) {
    throw new LeadDiscoveryError(502, 'DISCOVERY_UNAVAILABLE', `Could not reach OpenStreetMap business search: ${lastError || 'network error'}`);
  }
  let elements: OverpassElement[] = [];
  try {
    const body = await opRes.json() as { elements?: OverpassElement[] };
    elements = Array.isArray(body.elements) ? body.elements : [];
  } catch {
    throw new LeadDiscoveryError(502, 'DISCOVERY_INVALID_RESPONSE', 'OpenStreetMap returned an invalid response.');
  }

  const qWords = safeQuery.toLowerCase().split(/\s+/).filter((w) => w.length > 2);
  const queryStems = qWords.map((w) => w.replace(/s$/i, ''));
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
    if (queryStems.length > 0) {
      const hay = `${name} ${category} ${tags.shop ?? ''} ${tags.office ?? ''} ${tags.amenity ?? ''} ${tags.healthcare ?? ''} ${tags.craft ?? ''} ${tags.tourism ?? ''}`
        .toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).map((t) => t.replace(/s$/i, ''));
      const haySet = new Set(hay);
      const relevant = queryStems.some((q) => haySet.has(q) || [...haySet].some((h) => h.includes(q)));
      if (!relevant) continue;
    }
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
    provider: 'osm', query, location, radiusKm, candidates,
    attribution: 'Business data © OpenStreetMap contributors (ODbL). Search uses free public Nominatim and Overpass APIs; keep searches modest.',
  };
}
