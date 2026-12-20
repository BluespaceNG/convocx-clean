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
  source: 'osm' | 'google_places' | 'foursquare' | 'apollo' | 'brave_search' | 'companies_house';
  sourceRef: string;
  phone: string | null;
}

export interface DiscoveryResult {
  provider: 'osm' | 'google_places' | 'foursquare' | 'apollo' | 'brave_search' | 'companies_house';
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
  opts: { fetchImpl?: typeof fetch; timeoutMs?: number; apiKey?: string },
): Promise<DiscoveryResult> {
  const apiKey = (opts.apiKey ?? process.env.GOOGLE_PLACES_API_KEY ?? '').trim();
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

async function fetchJsonOrThrow(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number,
  providerLabel: string,
): Promise<unknown> {
  let res: Response;
  try {
    res = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  } catch (err: unknown) {
    throw new LeadDiscoveryError(502, 'DISCOVERY_UNAVAILABLE', `Could not reach ${providerLabel}: ${err instanceof Error ? err.message : 'network error'}`);
  }
  if (res.status === 401 || res.status === 403) {
    throw new LeadDiscoveryError(422, 'DISCOVERY_AUTH_FAILED', `${providerLabel} rejected the API key or the plan lacks API access.`);
  }
  if (res.status === 429) {
    throw new LeadDiscoveryError(502, 'DISCOVERY_RATE_LIMITED', `${providerLabel} rate or credit limit reached.`);
  }
  if (!res.ok) throw new LeadDiscoveryError(502, 'DISCOVERY_UNAVAILABLE', `${providerLabel} returned HTTP ${res.status}.`);
  try { return await res.json(); } catch {
    throw new LeadDiscoveryError(502, 'DISCOVERY_INVALID_RESPONSE', `${providerLabel} returned an invalid response.`);
  }
}

async function discoverFoursquare(
  input: { query: string; location: string; limit: number },
  opts: { fetchImpl: typeof fetch; timeoutMs: number; apiKey: string },
): Promise<DiscoveryResult> {
  const qs = new URLSearchParams({
    query: input.query,
    near: input.location,
    limit: String(input.limit),
    fields: 'fsq_id,name,location,categories,tel,website,geocodes',
  });
  const body = await fetchJsonOrThrow(opts.fetchImpl, `https://api.foursquare.com/v3/places/search?${qs.toString()}`, {
    headers: { Authorization: opts.apiKey, Accept: 'application/json' },
  }, opts.timeoutMs, 'Foursquare Places') as {
    results?: Array<{
      fsq_id?: string; name?: string; website?: string; tel?: string;
      location?: { formatted_address?: string; locality?: string; region?: string };
      categories?: Array<{ name?: string }>;
    }>;
  };
  const seen = new Set<string>();
  const candidates: DiscoveredBusiness[] = [];
  for (const place of body.results ?? []) {
    const name = String(place.name ?? '').trim();
    if (!name) continue;
    const website = normalizeWebsite(place.website);
    if (!website.websiteUrl || !website.domain) continue;
    if (seen.has(website.domain)) continue;
    seen.add(website.domain);
    candidates.push({
      companyName: name.slice(0, 255),
      websiteUrl: website.websiteUrl,
      domain: website.domain,
      contactEmail: null,
      location: (place.location?.formatted_address || [place.location?.locality, place.location?.region].filter(Boolean).join(', ') || input.location).slice(0, 255),
      industry: (place.categories?.[0]?.name ?? input.query).slice(0, 120),
      source: 'foursquare',
      sourceRef: `foursquare:${place.fsq_id ?? website.domain}`.slice(0, 500),
      phone: place.tel ?? null,
    });
    if (candidates.length >= input.limit) break;
  }
  return {
    provider: 'foursquare', query: input.query, location: input.location, radiusKm: 0, candidates,
    attribution: 'Business data from Foursquare Places API. Foursquare terms and plan usage apply.',
  };
}

async function discoverApollo(
  input: { query: string; location: string; limit: number },
  opts: { fetchImpl: typeof fetch; timeoutMs: number; apiKey: string },
): Promise<DiscoveryResult> {
  const body = await fetchJsonOrThrow(opts.fetchImpl, 'https://api.apollo.io/api/v1/organizations/search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Api-Key': opts.apiKey, Accept: 'application/json' },
    body: JSON.stringify({
      q_organization_name: input.query,
      organization_locations: [input.location],
      page: 1,
      per_page: input.limit,
    }),
  }, opts.timeoutMs, 'Apollo.io') as {
    organizations?: Array<{
      id?: string; name?: string; website_url?: string; primary_domain?: string;
      industry?: string; raw_address?: string; city?: string; state?: string; country?: string;
      phone?: string; organization_phone?: string; linkedin_url?: string;
    }>;
  };
  const seen = new Set<string>();
  const candidates: DiscoveredBusiness[] = [];
  for (const org of body.organizations ?? []) {
    const name = String(org.name ?? '').trim();
    if (!name) continue;
    const website = normalizeWebsite(org.website_url || org.primary_domain);
    if (!website.websiteUrl || !website.domain) continue;
    if (seen.has(website.domain)) continue;
    seen.add(website.domain);
    candidates.push({
      companyName: name.slice(0, 255),
      websiteUrl: website.websiteUrl,
      domain: website.domain,
      contactEmail: null,
      location: (org.raw_address || [org.city, org.state, org.country].filter(Boolean).join(', ') || input.location).slice(0, 255),
      industry: (org.industry ?? input.query).slice(0, 120),
      source: 'apollo',
      sourceRef: `apollo:${org.id ?? website.domain}`.slice(0, 500),
      phone: org.phone ?? org.organization_phone ?? null,
    });
    if (candidates.length >= input.limit) break;
  }
  return {
    provider: 'apollo', query: input.query, location: input.location, radiusKm: 0, candidates,
    attribution: 'Organization data from Apollo.io API. Apollo plan credits and terms apply.',
  };
}

const BRAVE_RESULT_DENYLIST = new Set([
  'yelp.com', 'tripadvisor.com', 'facebook.com', 'linkedin.com', 'instagram.com', 'youtube.com',
  'yellowpages.com', 'wikipedia.org', 'reddit.com', 'pinterest.com', 'foursquare.com', 'medium.com',
  'quora.com', 'glassdoor.com', 'indeed.com', 'amazon.com', 'google.com', 'bing.com',
]);

async function discoverBraveSearch(
  input: { query: string; location: string; limit: number },
  opts: { fetchImpl: typeof fetch; timeoutMs: number; apiKey: string },
): Promise<DiscoveryResult> {
  const qs = new URLSearchParams({
    q: `${input.query} in ${input.location}`,
    count: String(Math.min(20, input.limit)),
  });
  const body = await fetchJsonOrThrow(opts.fetchImpl, `https://api.search.brave.com/res/v1/web/search?${qs.toString()}`, {
    headers: { 'X-Subscription-Token': opts.apiKey, Accept: 'application/json' },
  }, opts.timeoutMs, 'Brave Search') as {
    web?: { results?: Array<{ title?: string; url?: string; description?: string }> };
  };
  const seen = new Set<string>();
  const candidates: DiscoveredBusiness[] = [];
  for (const result of body.web?.results ?? []) {
    const rawUrl = String(result.url ?? '').trim();
    let url: URL;
    try { url = new URL(rawUrl); } catch { continue; }
    if (!/^https?:$/i.test(url.protocol)) continue;
    const host = url.hostname.replace(/^www\./i, '').toLowerCase();
    if (BRAVE_RESULT_DENYLIST.has(host) || [...BRAVE_RESULT_DENYLIST].some((d) => host.endsWith(`.${d}`))) continue;
    if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(host)) continue;
    if (seen.has(host)) continue;
    const rawTitle = String(result.title ?? '').trim();
    const name = (rawTitle.split(/\s[|\-–—]\s/)[0] || rawTitle || host).trim().slice(0, 255);
    if (!name) continue;
    seen.add(host);
    candidates.push({
      companyName: name,
      websiteUrl: result.url ?? rawUrl,
      domain: host,
      contactEmail: null,
      location: input.location,
      industry: input.query,
      source: 'brave_search',
      sourceRef: rawUrl.slice(0, 500),
      phone: null,
    });
    if (candidates.length >= input.limit) break;
  }
  return {
    provider: 'brave_search', query: input.query, location: input.location, radiusKm: 0, candidates,
    attribution: 'Website results from Brave Search API. Brave query pricing and terms apply; verify each site before outreach.',
  };
}

async function discoverCompaniesHouse(
  input: { query: string; location: string; limit: number },
  opts: { fetchImpl: typeof fetch; timeoutMs: number; apiKey: string },
): Promise<DiscoveryResult> {
  const qs = new URLSearchParams({
    company_name_contains: input.query,
    registered_office_address: input.location,
    company_status: 'active',
    size: String(input.limit),
  });
  const auth = `Basic ${Buffer.from(`${opts.apiKey}:`).toString('base64')}`;
  const body = await fetchJsonOrThrow(opts.fetchImpl, `https://api.company-information.service.gov.uk/advanced-search/companies?${qs.toString()}`, {
    headers: { Authorization: auth, Accept: 'application/json' },
  }, opts.timeoutMs, 'Companies House') as {
    items?: Array<{
      company_name?: string; title?: string; company_number?: string; company_status?: string;
      company_type?: string; date_of_creation?: string; sic_codes?: string[];
      registered_office_address?: Record<string, string>;
      address_snippet?: string;
    }>;
  };
  const seen = new Set<string>();
  const candidates: DiscoveredBusiness[] = [];
  for (const item of body.items ?? []) {
    const name = String(item.company_name || item.title || '').trim();
    const number = String(item.company_number ?? '').trim();
    if (!name) continue;
    const key = number || name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const addr = item.registered_office_address ?? {};
    const address = [
      addr.premises, addr.address_line_1, addr.address_line_2,
      addr.locality, addr.postal_code, addr.country,
    ].filter(Boolean).join(', ') || item.address_snippet || input.location;
    const sic = Array.isArray(item.sic_codes) && item.sic_codes.length > 0 ? `SIC ${item.sic_codes.slice(0, 3).join(', ')}` : input.query;
    candidates.push({
      companyName: name.slice(0, 255),
      websiteUrl: null,
      domain: null,
      contactEmail: null,
      location: String(address).slice(0, 255),
      industry: sic.slice(0, 120),
      source: 'companies_house',
      sourceRef: `companies-house:${number || name}`.slice(0, 500),
      phone: null,
    });
    if (candidates.length >= input.limit) break;
  }
  return {
    provider: 'companies_house', query: input.query, location: input.location, radiusKm: 0, candidates,
    attribution: 'UK Companies House Advanced Search public data. Registered companies only; no website or email included — add a website/contact before outreach.',
  };
}

export async function discoverBusinesses(
  input: { query: string; location: string; radiusKm?: number; limit?: number; provider?: 'osm' | 'google_places' | 'foursquare' | 'apollo' | 'brave_search' | 'companies_house' },
  opts: { fetchImpl?: typeof fetch; timeoutMs?: number; apiKey?: string } = {},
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
  if (input.provider && input.provider !== 'osm') {
    const apiKey = String(opts.apiKey ?? '').trim();
    if (!apiKey) {
      throw new LeadDiscoveryError(422, 'DISCOVERY_PROVIDER_NOT_CONFIGURED', `${input.provider.replace(/_/g, ' ')} discovery needs an API key configured in Growth → Playbook or on the server.`);
    }
    const providerOpts = { fetchImpl, timeoutMs, apiKey };
    if (input.provider === 'foursquare') return discoverFoursquare({ query, location, limit }, providerOpts);
    if (input.provider === 'apollo') return discoverApollo({ query, location, limit }, providerOpts);
    if (input.provider === 'brave_search') return discoverBraveSearch({ query, location, limit }, providerOpts);
    if (input.provider === 'companies_house') return discoverCompaniesHouse({ query, location, limit }, providerOpts);
  }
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
