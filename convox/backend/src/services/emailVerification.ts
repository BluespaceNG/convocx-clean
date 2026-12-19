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
