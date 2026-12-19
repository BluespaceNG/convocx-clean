/**
 * Lightweight business email verification with no paid provider required.
 *
 * Checks syntax, disposable domains, generic/role inboxes (info@, support@,
 * sales@ etc) and DNS MX records. Returns a transparent status + reason so the
 * lead UI can show whether an address is deliverable and whether it belongs to
 * a named person or a shared role inbox.
 */
import dns from 'node:dns/promises';

export type EmailStatus = 'valid' | 'role_based' | 'unknown' | 'invalid';

export interface EmailVerificationResult {
  status: EmailStatus;
  roleBased: boolean;
  freeEmail: boolean;
  reason: string;
  mxHosts: string[];
  checkedAt: string;
}

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i;
const KNOWN_GTLDS = new Set([
  'com', 'org', 'net', 'edu', 'gov', 'mil', 'int', 'info', 'biz', 'name', 'pro', 'aero', 'coop', 'museum',
  'app', 'dev', 'io', 'ai', 'co', 'me', 'tv', 'xyz', 'online', 'site', 'store', 'shop', 'tech', 'cloud',
  'agency', 'studio', 'clinic', 'dental', 'health', 'care', 'solutions', 'services', 'digital', 'media',
  'marketing', 'design', 'email', 'consulting', 'law', 'finance', 'financial', 'capital', 'group', 'global',
  'company', 'business', 'network', 'systems', 'software', 'hosting', 'space', 'website', 'live', 'life',
  'world', 'today', 'news', 'blog', 'social', 'community', 'education', 'school', 'academy', 'institute',
  'foundation', 'fund', 'partners', 'ventures', 'works', 'team', 'tools', 'support', 'events', 'expert',
  'center', 'management', 'properties', 'realestate', 'rentals', 'travel', 'hotel', 'restaurant', 'food',
  'farm', 'energy', 'green', 'construction', 'ltd', 'limited', 'plc', 'ng', 'uk', 'us',
  // Reserved documentation TLDs used in tests/sandboxes.
  'example', 'test',
]);
const PLACEHOLDER_DOMAIN_RE = /(?:^|\.)(?:example\.(?:com|org|net|edu)|yourdomain\.[a-z]{2,}(?:\.[a-z]{2})?|yourcompany\.[a-z]{2,}(?:\.[a-z]{2})?|yourbusiness\.[a-z]{2,}|domain\.(?:com|net|org|tld|example)|company\.com|website\.com|email\.com|test\.(?:com|org|net)|localhost|invalid)$/i;
const PLACEHOLDER_LOCALS = new Set(['you', 'your', 'yourname', 'your.name', 'name', 'email', 'username', 'user', 'firstname', 'lastname', 'first.last', 'example', 'sample', 'someone']);
const CONCATENATED_EMAIL_LOCAL_RE = /^email(?:hello|info|support|sales|contact|admin|office|team|us|me)$/i;

export function hasValidEmailTld(domain: string): boolean {
  const tld = String(domain ?? '').toLowerCase().split('.').filter(Boolean).pop() ?? '';
  if (!/^[a-z]{2,24}$/.test(tld)) return false;
  return tld.length === 2 || KNOWN_GTLDS.has(tld);
}

export function isPlaceholderEmailAddress(raw: string): boolean {
  const email = String(raw ?? '').trim().toLowerCase();
  if (!EMAIL_RE.test(email)) return false;
  const [local, domain] = email.split('@');
  if (!local || !domain) return false;
  if (PLACEHOLDER_LOCALS.has(local) || CONCATENATED_EMAIL_LOCAL_RE.test(local)) return true;
  if (PLACEHOLDER_DOMAIN_RE.test(domain)) return true;
  if (/(?:^|\.)(?:yourdomain|yourcompany|yourbusiness|domain|company|website|email|sample|acme|foo|bar)\./i.test(domain + '.')) return true;
  return false;
}

export function isFreeEmailDomain(domain: string): boolean {
  return FREE_EMAIL_DOMAINS.has(String(domain ?? '').toLowerCase());
}
const DISPOSABLE_DOMAINS = new Set([
  'mailinator.com', 'guerrillamail.com', 'guerrillamail.info', '10minutemail.com',
  'tempmail.com', 'temp-mail.org', 'throwawaymail.com', 'yopmail.com', 'sharklasers.com',
  'trashmail.com', 'getnada.com', 'dispostable.com', 'maildrop.cc', 'moakt.com',
  'emailondeck.com', 'mohmal.com', 'mintemail.com', 'spamgourmet.com',
]);
const ROLE_LOCALS = new Set([
  'info', 'support', 'contact', 'hello', 'hi', 'sales', 'admin', 'administrator',
  'office', 'enquiries', 'enquiry', 'inquiries', 'inquiry', 'help', 'helpdesk',
  'billing', 'accounts', 'accounting', 'marketing', 'team', 'care', 'customercare',
  'customerservice', 'service', 'services', 'orders', 'bookings', 'booking',
  'reception', 'frontdesk', 'hr', 'jobs', 'careers', 'press', 'media', 'partners',
  'partnerships', 'general', 'mail', 'email', 'noreply', 'no-reply', 'webmaster',
]);
const FREE_EMAIL_DOMAINS = new Set([
  'gmail.com', 'googlemail.com', 'yahoo.com', 'ymail.com', 'outlook.com', 'hotmail.com',
  'live.com', 'aol.com', 'icloud.com', 'proton.me', 'protonmail.com', 'zoho.com',
]);

interface VerifyOptions {
  resolveMx?: (domain: string) => Promise<Array<{ exchange: string; priority: number }>>;
  timeoutMs?: number;
}

export async function verifyEmailAddress(raw: string, opts: VerifyOptions = {}): Promise<EmailVerificationResult> {
  const email = String(raw ?? '').trim().toLowerCase();
  const checkedAt = new Date().toISOString();
  const base = { roleBased: false, freeEmail: false, mxHosts: [] as string[], checkedAt };
  if (!EMAIL_RE.test(email)) {
    return { ...base, status: 'invalid', reason: 'Enter a valid email address.' };
  }
  const [local, domain] = email.split('@');
  if (!local || !domain) return { ...base, status: 'invalid', reason: 'Enter a valid email address.' };
  if (isPlaceholderEmailAddress(email)) {
    return { ...base, status: 'invalid', reason: 'This looks like a placeholder or example email address, not a real business inbox.' };
  }
  if (!hasValidEmailTld(domain)) {
    return { ...base, status: 'invalid', reason: 'This email domain has an invalid or incomplete ending.' };
  }
  if (DISPOSABLE_DOMAINS.has(domain) || /(?:mailinator|guerrillamail|10minutemail|yopmail|temp-mail)\./i.test(domain)) {
    return { ...base, status: 'invalid', reason: 'Disposable or temporary email domains cannot be used for outreach.' };
  }
  const roleBased = ROLE_LOCALS.has(local) || /^(support|info|sales|contact|hello|enquiries?|admin|office|marketing|billing)[+._-]/i.test(local);
  const freeEmail = FREE_EMAIL_DOMAINS.has(domain);
  let mxHosts: string[] = [];
  try {
    const resolver = opts.resolveMx ?? ((d: string) => dns.resolveMx(d));
    const timeoutMs = opts.timeoutMs ?? 3500;
    const records = await Promise.race([
      resolver(domain),
      new Promise<never>((_, reject) => setTimeout(() => reject(Object.assign(new Error('DNS timeout'), { code: 'ETIMEOUT' })), timeoutMs)),
    ]);
    mxHosts = (records ?? []).map((r) => r.exchange).filter(Boolean).slice(0, 3);
    if (mxHosts.length === 0) {
      return { ...base, status: 'invalid', roleBased, freeEmail, reason: 'This domain has no mail server (MX) records.' };
    }
  } catch (err: unknown) {
    const code = String((err as { code?: string })?.code ?? '');
    if (['ENOTFOUND', 'ENODATA', 'NXDOMAIN'].includes(code) || /not found|no data/i.test(String((err as Error)?.message ?? ''))) {
      return { ...base, status: 'invalid', roleBased, freeEmail, reason: 'This domain could not be found or has no mail server.' };
    }
    return {
      ...base, status: 'unknown', roleBased, freeEmail,
      reason: 'Could not confirm the mail server right now. Try verification again later.',
    };
  }
  if (roleBased) {
    return {
      ...base, status: 'role_based', roleBased, freeEmail, mxHosts,
      reason: `Valid business domain, but ${local}@ is a shared role inbox rather than a named decision maker.`,
    };
  }
  return {
    ...base, status: 'valid', roleBased, freeEmail, mxHosts,
    reason: freeEmail
      ? 'Mail server found, but this is a free email address rather than a company domain.'
      : 'Mail server found for this business email.',
  };
}
