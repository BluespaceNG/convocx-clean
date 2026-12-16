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
