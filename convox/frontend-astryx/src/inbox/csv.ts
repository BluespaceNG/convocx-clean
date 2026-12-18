/** Minimal RFC-4180-ish CSV parsing for contact/campaign imports. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  const src = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') { field += '"'; i += 1; } else inQuotes = false;
      } else field += ch;
      continue;
    }
    if (ch === '"') { inQuotes = true; continue; }
    if (ch === ',') { row.push(field); field = ''; continue; }
    if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i += 1;
      row.push(field);
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
      field = '';
      continue;
    }
    field += ch;
  }
  row.push(field);
  if (row.some((c) => c.trim() !== '')) rows.push(row);
  return rows;
}

export interface ParsedRecipient {
  name?: string;
  email?: string;
  phone?: string;
}

/** Parse a contact CSV with a header row containing any of name/email/phone. */
export function parseContactsCsv(text: string): ParsedRecipient[] {
  const rows = parseCsv(text);
  if (rows.length === 0) return [];
  const header = rows[0].map((h) => h.trim().toLowerCase());
  const idx = (names: string[]) => header.findIndex((h) => names.includes(h));
  let nameI = idx(['name', 'full name', 'fullname', 'display name', 'customer']);
  let emailI = idx(['email', 'e-mail', 'email address', 'mail']);
  let phoneI = idx(['phone', 'phone number', 'tel', 'mobile', 'whatsapp', 'msisdn']);
  const hasHeader = nameI >= 0 || emailI >= 0 || phoneI >= 0;
  // Headerless fallback: name,email,phone positional.
  if (!hasHeader) { nameI = 0; emailI = 1; phoneI = 2; }
  const data = hasHeader ? rows.slice(1) : rows;
  const out: ParsedRecipient[] = [];
  for (const r of data) {
    const name = r[nameI]?.trim() || undefined;
    const email = r[emailI]?.trim() || undefined;
    const phone = r[phoneI]?.trim() || undefined;
    if (!email && !phone) continue;
    out.push({ ...(name ? { name } : {}), ...(email ? { email } : {}), ...(phone ? { phone } : {}) });
  }
  return out;
}

export const CONTACTS_CSV_TEMPLATE = 'name,email,phone\nAda Obi,ada@example.com,+2348031112233\nTunde Ade,tunde@example.com,+2348054445566\n';

export interface OutreachCsvRow {
  company?: string;
  domain?: string;
  website?: string;
  name?: string;
  email?: string;
  title?: string;
  location?: string;
  industry?: string;
}

/** Parse a Growth import: either a CSV with headers (company, domain/website,
 *  name, email, title, location, industry) or a plain one-per-line domain /
 *  website list. */
export function parseOutreachInput(text: string): OutreachCsvRow[] {
  const raw = String(text ?? '').replace(/^\uFEFF/, '').trim();
  if (!raw) return [];
  const trimmedLines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (trimmedLines.length > 0 && trimmedLines.every((l) => !l.includes(','))) {
    return trimmedLines.map((line) => ({ website: line, domain: line }));
  }
  const rows = parseCsv(raw);
  if (rows.length === 0) return [];
  const header = rows[0].map((h) => h.trim().toLowerCase());
  const pick = (names: string[]) => header.findIndex((h) => names.includes(h));
  const idx = {
    company: pick(['company', 'company name', 'companyname', 'organization', 'business']),
    domain: pick(['domain', 'website', 'url', 'site', 'website url', 'websiteurl']),
    name: pick(['name', 'contact', 'contact name', 'full name', 'fullname']),
    email: pick(['email', 'contact email', 'e-mail', 'email address', 'mail']),
    title: pick(['title', 'job title', 'role', 'contact title']),
    location: pick(['location', 'city', 'country']),
    industry: pick(['industry', 'sector', 'niche']),
  };
  const hasHeader = Object.values(idx).some((i) => i >= 0);
  if (!hasHeader) return [];
  const out: OutreachCsvRow[] = [];
  for (const r of rows.slice(1)) {
    const get = (i: number) => (i >= 0 ? (r[i] ?? '').trim() : '');
    const row: OutreachCsvRow = {
      company: get(idx.company) || undefined,
      website: get(idx.domain) || undefined,
      name: get(idx.name) || undefined,
      email: get(idx.email) || undefined,
      title: get(idx.title) || undefined,
      location: get(idx.location) || undefined,
      industry: get(idx.industry) || undefined,
    };
    if (row.company || row.website || row.email) out.push(row);
  }
  return out;
}

export const OUTREACH_CSV_TEMPLATE = 'company,domain,name,email,title,location,industry\nHarbor Physio,harborphysio.com,Maya Chen,maya@harborphysio.com,Owner,Westfield,Physiotherapy\nBrightSmile Dental,brightsmile.co,Grace Kim,grace@brightsmile.co,Practice Manager,Lagos,Dental\n';
