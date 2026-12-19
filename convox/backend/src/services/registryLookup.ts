/**
 * Business registration lookup.
 *
 * Deep search uses the UK Companies House public API when a free
 * COMPANIES_HOUSE_API_KEY is configured. Without a key, and for Nigeria/US
 * registries that do not expose a simple open API, the endpoint returns
 * official/public search links and cost notes so the workflow stays manual
 * and compliant. No registry pages are scraped.
 */
export interface RegistryLink {
  key: string;
  label: string;
  url: string;
  cost: string;
}

export interface RegistryOfficer {
  name: string;
  role: string | null;
  appointed_on?: string | null;
  resigned_on?: string | null;
  occupation?: string | null;
}

export interface RegistryMatch {
  name: string;
  number: string;
  status: string | null;
  type?: string | null;
  address?: string | null;
  incorporated?: string | null;
  officers: RegistryOfficer[];
  officersUrl?: string | null;
}

export interface RegistrySearchResult {
  configured: boolean;
  provider: 'companies_house';
  jurisdiction: 'uk';
  query: string;
  matches: RegistryMatch[];
  links: RegistryLink[];
  notes: string[];
}

export class RegistryLookupError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'RegistryLookupError';
    this.status = status;
    this.code = code;
  }
}

export function buildRegistryLinks(company: string): RegistryLink[] {
  const q = encodeURIComponent(String(company ?? '').trim());
  return [
    { key: 'cac', label: 'CAC Nigeria', url: 'https://search.cac.gov.ng/', cost: 'Free public search; certified extracts may carry a small official fee.' },
    { key: 'uk', label: 'UK Companies House', url: `https://find-and-update.company-information.service.gov.uk/search?q=${q}`, cost: 'Free search; free API key available for live lookup.' },
    { key: 'open', label: 'OpenCorporates', url: `https://opencorporates.com/companies?q=${q}`, cost: 'Free web search; bulk/API access is paid.' },
    { key: 'sec', label: 'SEC EDGAR (US public)', url: `https://www.sec.gov/cgi-bin/browse-edgar?company=${q}&type=10-K&action=getcompany`, cost: 'Free public filings.' },
  ];
}

interface CompaniesHouseSearchItem {
  title?: string; company_number?: string; company_status?: string; company_type?: string;
  address_snippet?: string; date_of_creation?: string;
  links?: { self?: string; officers?: string };
}
interface CompaniesHouseOfficersResponse {
  items?: Array<{
    name?: string; officer_role?: string; appointed_on?: string; resigned_on?: string; occupation?: string;
  }>;
}

export async function deepRegistrySearch(
  companyRaw: string,
  opts: { apiKey?: string; fetchImpl?: typeof fetch; timeoutMs?: number; maxMatches?: number } = {},
): Promise<RegistrySearchResult> {
  const company = String(companyRaw ?? '').trim().slice(0, 160);
  const links = buildRegistryLinks(company);
  const base: RegistrySearchResult = {
    configured: false,
    provider: 'companies_house',
    jurisdiction: 'uk',
    query: company,
    matches: [],
    links,
    notes: [
      'Deep search is available for the UK Companies House API with a free application key (COMPANIES_HOUSE_API_KEY).',
      'CAC Nigeria and OpenCorporates are opened through official search links; certified extracts or API plans can cost money.',
    ],
  };
  if (!company) throw new RegistryLookupError(422, 'REGISTRY_QUERY_REQUIRED', 'Enter a company name to search.');
  const apiKey = String(opts.apiKey ?? process.env.COMPANIES_HOUSE_API_KEY ?? '').trim();
  if (!apiKey) return base;

  const fetchImpl = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 12_000;
  const auth = `Basic ${Buffer.from(`${apiKey}:`).toString('base64')}`;
  const request = async <T>(url: string): Promise<T> => {
    let res: Response;
    try {
      res = await fetchImpl(url, {
        headers: { Authorization: auth, Accept: 'application/json' },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err: unknown) {
      throw new RegistryLookupError(502, 'REGISTRY_UNAVAILABLE', `Could not reach Companies House: ${err instanceof Error ? err.message : 'network error'}`);
    }
    if (res.status === 401 || res.status === 403) {
      throw new RegistryLookupError(502, 'REGISTRY_AUTH_FAILED', 'Companies House rejected the API key. Check COMPANIES_HOUSE_API_KEY.');
    }
    if (res.status === 429) {
      throw new RegistryLookupError(502, 'REGISTRY_RATE_LIMITED', 'Companies House rate limit reached. Try again shortly.');
    }
    if (!res.ok) {
      throw new RegistryLookupError(502, 'REGISTRY_SEARCH_FAILED', `Companies House returned HTTP ${res.status}.`);
    }
    return await res.json() as T;
  };

  const search = await request<{ items?: CompaniesHouseSearchItem[] }>(
    `https://api.company-information.service.gov.uk/search/companies?q=${encodeURIComponent(company)}&items_per_page=${Math.max(1, Math.min(5, opts.maxMatches ?? 3))}`,
  );
  const items = (search.items ?? []).slice(0, Math.max(1, Math.min(5, opts.maxMatches ?? 3)));
  const matches: RegistryMatch[] = await Promise.all(items.map(async (item) => {
    const number = String(item.company_number ?? '').trim();
    let officers: RegistryOfficer[] = [];
    let officersUrl: string | null = null;
    if (/^[A-Z0-9]{4,12}$/i.test(number)) {
      officersUrl = `https://find-and-update.company-information.service.gov.uk/company/${encodeURIComponent(number)}/officers`;
      try {
        const off = await request<CompaniesHouseOfficersResponse>(
          `https://api.company-information.service.gov.uk/company/${encodeURIComponent(number)}/officers?items_per_page=10`,
        );
        officers = (off.items ?? []).map((o) => ({
          name: String(o.name ?? '').trim(),
          role: o.officer_role ?? null,
          appointed_on: o.appointed_on ?? null,
          resigned_on: o.resigned_on ?? null,
          occupation: o.occupation ?? null,
        })).filter((o) => o.name);
      } catch {
        officers = [];
      }
    }
    return {
      name: String(item.title ?? '').trim(),
      number,
      status: item.company_status ?? null,
      type: item.company_type ?? null,
      address: item.address_snippet ?? null,
      incorporated: item.date_of_creation ?? null,
      officers,
      officersUrl,
    };
  }));

  return {
    ...base,
    configured: true,
    matches: matches.filter((m) => m.name || m.number),
    notes: [
      'Live results from the UK Companies House public API. Free API key required; no per-search fee from Companies House.',
      'Director names still need public profile/email research and verification before outreach.',
    ],
  };
}
