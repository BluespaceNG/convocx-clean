/**
 * Optional paid contact enrichment + mailbox verification providers.
 *
 * Workspace admins connect their own Hunter.io key (contact search + mailbox
 * verification) and/or Listclean key (mailbox verification only) in Growth →
 * Playbook. Keys are encrypted at rest with ENCRYPTION_KEY and never returned
 * to the browser. Calls only run on explicit clicks and use the workspace's
 * own provider credits.
 */
import type { Db } from './conversations';
import { encrypt, decrypt } from '../utils/crypto';
import { isPlaceholderEmailAddress, hasValidEmailTld, isFreeEmailDomain, verifyEmailAddress, type EmailStatus } from './emailVerification';

export const GROWTH_PROVIDERS_SETTING_KEY = 'growth_providers';
const DECISION_TITLE_RE = /\b(founder|co[- ]?founder|ceo|chief executive|owner|managing director|director|partner|principal|president|head of [a-z ]+|manager|vp|vice president)\b/i;

export interface HunterProviderStatus {
  configured: boolean;
  enabled: boolean;
  keyHint: string | null;
}

export interface GrowthProvidersStatus {
  providers: { hunter: HunterProviderStatus; listclean: HunterProviderStatus };
  notes: string[];
}

export interface HunterCandidate {
  email: string;
  name: string;
  firstName: string | null;
  lastName: string | null;
  position: string | null;
  confidence: number | null;
  seniority: string | null;
  department: string | null;
  linkedin: string | null;
  decisionMaker: boolean;
  verificationStatus: string | null;
}

export class EnrichmentError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'EnrichmentError';
    this.status = status;
    this.code = code;
  }
}

type MailboxProvider = 'hunter' | 'listclean';

interface StoredProviderConfig {
  enabled?: boolean;
  apiKeyEnc?: string;
}

interface StoredProviders {
  hunter?: StoredProviderConfig;
  listclean?: StoredProviderConfig;
}

async function loadStored(pg: Db, workspaceId: string | null): Promise<StoredProviders> {
  if (!workspaceId) return {};
  try {
    const { rows } = await pg.query<{ value: unknown }>(
      'SELECT value FROM workspace_settings WHERE workspace_id = $1 AND key = $2 LIMIT 1',
      [workspaceId, GROWTH_PROVIDERS_SETTING_KEY],
    );
    const raw = rows[0]?.value;
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as StoredProviders : {};
  } catch {
    return {};
  }
}

function decodeKey(stored: StoredProviders, provider: MailboxProvider): string {
  const enc = stored[provider]?.apiKeyEnc;
  if (!enc || typeof enc !== 'string') return '';
  try { return decrypt(enc); } catch { return ''; }
}

function providerStatus(stored: StoredProviders, provider: MailboxProvider): HunterProviderStatus {
  const key = decodeKey(stored, provider);
  return {
    configured: Boolean(key),
    enabled: stored[provider]?.enabled === true && Boolean(key),
    keyHint: key ? key.slice(-4) : null,
  };
}

export async function getProviderStatus(pg: Db, workspaceId: string | null): Promise<GrowthProvidersStatus> {
  const stored = await loadStored(pg, workspaceId);
  return {
    providers: {
      hunter: providerStatus(stored, 'hunter'),
      listclean: providerStatus(stored, 'listclean'),
    },
    notes: [
      'Hunter.io is optional and paid. You bring your own Hunter key; contact search uses your Hunter plan credits.',
      'Listclean is optional pay-as-you-go mailbox verification. You bring your own Listclean credits/key.',
      'Keys are encrypted at rest and never shown again after saving.',
      'No provider calls run automatically. ConvoCX only calls them when you click Find more contacts or Check mailbox on a lead.',
    ],
  };
}

export interface ProviderSettingsInput {
  hunterApiKey?: string;
  hunterEnabled?: boolean;
  clearHunterKey?: boolean;
  listcleanApiKey?: string;
  listcleanEnabled?: boolean;
  clearListcleanKey?: boolean;
}

export async function saveProviderSettings(
  pg: Db,
  workspaceId: string | null,
  input: ProviderSettingsInput,
): Promise<GrowthProvidersStatus> {
  if (!workspaceId) throw new EnrichmentError(422, 'WORKSPACE_REQUIRED', 'Select a workspace before saving provider settings.');
  const stored = await loadStored(pg, workspaceId);
  const next: StoredProviders = { ...stored };
  const apply = (
    provider: MailboxProvider,
    label: string,
    apiKeyInput: string | undefined,
    enabledInput: boolean | undefined,
    clear: boolean | undefined,
  ) => {
    let apiKeyEnc = stored[provider]?.apiKeyEnc;
    if (clear) apiKeyEnc = undefined;
    const submittedKey = apiKeyInput?.trim();
    if (submittedKey) {
      if (submittedKey.length < 10 || submittedKey.length > 300 || /\s/.test(submittedKey)) {
        throw new EnrichmentError(422, 'ENRICHMENT_KEY_INVALID', `Enter a valid ${label} API key.`);
      }
      apiKeyEnc = encrypt(submittedKey);
    }
    let enabled = enabledInput !== undefined ? enabledInput === true : stored[provider]?.enabled === true;
    if (!apiKeyEnc) enabled = false;
    next[provider] = {
      enabled,
      ...(apiKeyEnc ? { apiKeyEnc } : {}),
    };
  };
  if (input.hunterApiKey !== undefined || input.hunterEnabled !== undefined || input.clearHunterKey !== undefined) {
    apply('hunter', 'Hunter.io', input.hunterApiKey, input.hunterEnabled, input.clearHunterKey);
  }
  if (input.listcleanApiKey !== undefined || input.listcleanEnabled !== undefined || input.clearListcleanKey !== undefined) {
    apply('listclean', 'Listclean', input.listcleanApiKey, input.listcleanEnabled, input.clearListcleanKey);
  }
  await pg.query(
    `INSERT INTO workspace_settings (workspace_id, key, value, updated_at)
     VALUES ($1, $2, $3::jsonb, NOW())
     ON CONFLICT (workspace_id, key) DO UPDATE SET value = $3::jsonb, updated_at = NOW()`,
    [workspaceId, GROWTH_PROVIDERS_SETTING_KEY, JSON.stringify(next)],
  );
  return getProviderStatus(pg, workspaceId);
}

interface HunterEmailItem {
  value?: string; type?: string; confidence?: number; first_name?: string | null; last_name?: string | null;
  position?: string | null; seniority?: string | null; department?: string | null; linkedin?: string | null;
  verification?: { status?: string | null };
}

export async function enrichLeadFromHunter(
  pg: Db,
  opts: {
    accountId: string; workspaceId: string | null; userId: string; leadId: string;
    fetchImpl?: typeof fetch; timeoutMs?: number;
  },
): Promise<{ provider: 'hunter'; domain: string; candidates: HunterCandidate[]; lead: Record<string, unknown> }> {
  const leadRes = await pg.query<{
    id: string; campaign_id: string; company_name: string; domain: string | null; website_url: string | null;
    contact_email: string | null; contact_name: string | null; contact_title: string | null; contact_id: string | null;
  }>(
    `SELECT id, campaign_id, company_name, domain, website_url, contact_email, contact_name, contact_title, contact_id
     FROM outreach_leads
     WHERE id = $1::uuid AND account_id = $2 AND workspace_id IS NOT DISTINCT FROM $3::uuid LIMIT 1`,
    [opts.leadId, opts.accountId, opts.workspaceId],
  );
  const lead = leadRes.rows[0];
  if (!lead) throw new EnrichmentError(404, 'OUTREACH_LEAD_NOT_FOUND', 'Lead not found');
  const stored = await loadStored(pg, opts.workspaceId);
  const key = decodeKey(stored, 'hunter');
  if (!key || stored.hunter?.enabled !== true) {
    throw new EnrichmentError(422, 'ENRICHMENT_NOT_CONFIGURED', 'Connect and enable Hunter.io in Growth → Playbook before running paid enrichment.');
  }
  const domain = (() => {
    const fromLead = String(lead.domain ?? '').trim().toLowerCase().replace(/^www\./, '');
    if (fromLead) return fromLead;
    const emailDomain = String(lead.contact_email ?? '').split('@')[1]?.trim().toLowerCase();
    if (emailDomain) return emailDomain;
    try { return lead.website_url ? new URL(lead.website_url).hostname.replace(/^www\./, '').toLowerCase() : ''; } catch { return ''; }
  })();
  if (!domain || !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(domain)) {
    throw new EnrichmentError(422, 'ENRICHMENT_DOMAIN_REQUIRED', 'Add a company domain or website before searching for contacts.');
  }

  const fetchImpl = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 15_000;
  const url = `https://api.hunter.io/v2/domain-search?domain=${encodeURIComponent(domain)}&api_key=${encodeURIComponent(key)}&limit=10`;
  let res: Response;
  try {
    res = await fetchImpl(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs) });
  } catch (err: unknown) {
    throw new EnrichmentError(502, 'ENRICHMENT_UNAVAILABLE', `Could not reach Hunter.io: ${err instanceof Error ? err.message : 'network error'}`);
  }
  if (res.status === 401 || res.status === 403) {
    throw new EnrichmentError(502, 'ENRICHMENT_AUTH_FAILED', 'Hunter.io rejected the API key. Update it in Growth → Playbook.');
  }
  if (res.status === 429) {
    throw new EnrichmentError(502, 'ENRICHMENT_RATE_LIMITED', 'Hunter.io rate limit or credit limit reached. Check your Hunter plan.');
  }
  if (!res.ok) {
    throw new EnrichmentError(502, 'ENRICHMENT_SEARCH_FAILED', `Hunter.io returned HTTP ${res.status}.`);
  }
  let body: { data?: { emails?: HunterEmailItem[] } };
  try { body = await res.json() as { data?: { emails?: HunterEmailItem[] } }; } catch {
    throw new EnrichmentError(502, 'ENRICHMENT_INVALID_RESPONSE', 'Hunter.io returned an invalid response.');
  }
  const seen = new Set<string>();
  const candidates: HunterCandidate[] = [];
  for (const item of body.data?.emails ?? []) {
    const email = String(item.value ?? '').trim().toLowerCase();
    if (!email || seen.has(email)) continue;
    if (!/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(email)) continue;
    if (isPlaceholderEmailAddress(email) || !hasValidEmailTld(email.split('@')[1] ?? '') || isFreeEmailDomain(email.split('@')[1] ?? '')) continue;
    seen.add(email);
    const firstName = item.first_name?.trim() || null;
    const lastName = item.last_name?.trim() || null;
    const name = [firstName, lastName].filter(Boolean).join(' ') || item.position?.trim() || email;
    const position = item.position?.trim() || null;
    const confidence = Number.isFinite(Number(item.confidence)) ? Number(item.confidence) : null;
    candidates.push({
      email, name, firstName, lastName, position, confidence,
      seniority: item.seniority?.trim() || null,
      department: item.department?.trim() || null,
      linkedin: item.linkedin?.trim() || null,
      decisionMaker: Boolean(position && DECISION_TITLE_RE.test(position)),
      verificationStatus: item.verification?.status?.trim() || null,
    });
    if (candidates.length >= 10) break;
  }
  candidates.sort((a, b) => Number(b.decisionMaker) - Number(a.decisionMaker) || (b.confidence ?? 0) - (a.confidence ?? 0));
  await pg.query(
    `INSERT INTO outreach_activities (account_id, workspace_id, campaign_id, lead_id, actor_user_id, type, detail, metadata)
     VALUES ($1, $2, $3, $4, $5, 'enrichment.searched', $6, $7::jsonb)`,
    [
      opts.accountId, opts.workspaceId, lead.campaign_id, lead.id, opts.userId,
      `Hunter.io contact search for ${lead.company_name} (${domain}) · ${candidates.length} candidate${candidates.length === 1 ? '' : 's'}`.slice(0, 500),
      JSON.stringify({ provider: 'hunter', domain, candidates: candidates.length, decisionMakers: candidates.filter((c) => c.decisionMaker).length }),
    ],
  ).catch(() => undefined);
  return { provider: 'hunter', domain, candidates, lead };
}

export interface MailboxVerification {
  email: string;
  status: EmailStatus;
  reason: string;
  roleBased: boolean;
  freeEmail: boolean;
  provider: MailboxProvider;
  mailboxStatus: string | null;
  mailboxResult: string | null;
  score: number | null;
  acceptAll: boolean;
  smtpCheck: boolean | null;
  remarks?: string | null;
  mxFound?: boolean | null;
  checkedAt: string;
}

export interface ListcleanVerifyData {
  email?: string;
  status?: string;
  remarks?: string;
  disposable?: boolean | null;
  role_based?: boolean | null;
  mx_found?: boolean | null;
  mx_records?: string | null;
  msp?: string | null;
  email_user?: string | null;
  email_domain?: string | null;
  free_email?: boolean | null;
}

interface HunterVerifierData {
  status?: string;
  result?: string;
  score?: number;
  email?: string;
  disposable?: boolean | null;
  webmail?: boolean | null;
  accept_all?: boolean | null;
  block?: boolean | null;
  smtp_check?: boolean | null;
}

/**
 * Optional mailbox-level check through Hunter.io's Email Verifier API.
 * Only runs on explicit user click with the workspace's own Hunter key and
 * credits. The free verification checks syntax + MX only; this asks the paid
 * provider to probe the specific mailbox and flag bounces/catch-all domains.
 */
export async function verifyLeadMailboxWithHunter(
  pg: Db,
  opts: {
    accountId: string; workspaceId: string | null; userId: string; leadId: string;
    fetchImpl?: typeof fetch; timeoutMs?: number;
    verifyImpl?: typeof verifyEmailAddress;
  },
): Promise<{ lead: Record<string, unknown>; verification: MailboxVerification }> {
  const leadRes = await pg.query<{ id: string; campaign_id: string; contact_email: string | null }>(
    `SELECT id, campaign_id, contact_email FROM outreach_leads
     WHERE id = $1::uuid AND account_id = $2 AND workspace_id IS NOT DISTINCT FROM $3::uuid LIMIT 1`,
    [opts.leadId, opts.accountId, opts.workspaceId],
  );
  const lead = leadRes.rows[0];
  if (!lead) throw new EnrichmentError(404, 'OUTREACH_LEAD_NOT_FOUND', 'Lead not found');
  const email = String(lead.contact_email ?? '').trim().toLowerCase();
  if (!email) throw new EnrichmentError(422, 'OUTREACH_EMAIL_MISSING', 'Add a business email before checking the mailbox.');
  const stored = await loadStored(pg, opts.workspaceId);
  const key = decodeKey(stored, 'hunter');
  if (!key || stored.hunter?.enabled !== true) {
    throw new EnrichmentError(422, 'ENRICHMENT_NOT_CONFIGURED', 'Connect and enable Hunter.io in Growth → Playbook before running a paid mailbox check.');
  }
  const local = await (opts.verifyImpl ?? verifyEmailAddress)(email);
  if (local.status === 'invalid') {
    throw new EnrichmentError(422, 'OUTREACH_EMAIL_INVALID', local.reason);
  }

  const fetchImpl = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 15_000;
  const url = `https://api.hunter.io/v2/email-verifier?email=${encodeURIComponent(email)}&api_key=${encodeURIComponent(key)}`;
  let res: Response;
  try {
    res = await fetchImpl(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs) });
  } catch (err: unknown) {
    throw new EnrichmentError(502, 'ENRICHMENT_UNAVAILABLE', `Could not reach Hunter.io: ${err instanceof Error ? err.message : 'network error'}`);
  }
  if (res.status === 401 || res.status === 403) {
    throw new EnrichmentError(502, 'ENRICHMENT_AUTH_FAILED', 'Hunter.io rejected the API key. Update it in Growth → Playbook.');
  }
  if (res.status === 429) {
    throw new EnrichmentError(502, 'ENRICHMENT_RATE_LIMITED', 'Hunter.io rate limit or credit limit reached. Check your Hunter plan.');
  }
  if (!res.ok) {
    throw new EnrichmentError(502, 'ENRICHMENT_SEARCH_FAILED', `Hunter.io returned HTTP ${res.status}.`);
  }
  let body: { data?: HunterVerifierData };
  try {
    body = await res.json() as { data?: HunterVerifierData };
  } catch {
    throw new EnrichmentError(502, 'ENRICHMENT_INVALID_RESPONSE', 'Hunter.io returned an invalid response.');
  }
  const data = body.data ?? {};
  const mailboxStatus = data.status ? String(data.status).trim().toLowerCase() : null;
  const mailboxResult = data.result ? String(data.result).trim().toLowerCase() : null;
  const score = Number.isFinite(Number(data.score)) ? Math.round(Number(data.score)) : null;
  const acceptAll = data.accept_all === true;
  const smtpCheck = typeof data.smtp_check === 'boolean' ? data.smtp_check : null;
  const scoreNote = score != null ? ` (score ${score}%)` : '';

  let status: EmailStatus;
  let reason: string;
  if (mailboxResult === 'undeliverable' || mailboxStatus === 'invalid' || data.disposable === true || data.block === true) {
    status = 'invalid';
    reason = `Hunter.io mailbox check: this specific mailbox is undeliverable and would likely bounce${scoreNote}.`;
  } else if (mailboxResult === 'deliverable' || mailboxStatus === 'valid') {
    status = local.roleBased ? 'role_based' : 'valid';
    reason = local.roleBased
      ? `Hunter.io mailbox check: shared role inbox appeared deliverable${scoreNote}.`
      : `Hunter.io mailbox check: mailbox appeared deliverable${scoreNote}${local.freeEmail ? ' (free inbox, valid for a small business)' : ''}.`;
  } else if (mailboxStatus === 'accept_all' || mailboxResult === 'risky' || acceptAll) {
    status = 'unknown';
    reason = `Hunter.io could not confirm this specific mailbox${acceptAll ? ' because the domain is catch-all' : ''}${scoreNote}. Treat as risky: sending may bounce.`;
  } else {
    status = 'unknown';
    reason = `Hunter.io mailbox check was inconclusive${scoreNote}. Treat as risky and verify through another channel if possible.`;
  }

  const checkedAt = new Date().toISOString();
  const updated = await pg.query<Record<string, unknown>>(
    `UPDATE outreach_leads
     SET email_status = $2, email_verified_at = NOW(), email_status_note = $3, updated_at = NOW()
     WHERE id = $1::uuid AND account_id = $4
     RETURNING *`,
    [lead.id, status, reason.slice(0, 500), opts.accountId],
  );
  await pg.query(
    `INSERT INTO outreach_activities (account_id, workspace_id, campaign_id, lead_id, actor_user_id, type, detail, metadata)
     VALUES ($1, $2, $3, $4, $5, 'email.mailbox_verified', $6, $7::jsonb)`,
    [
      opts.accountId, opts.workspaceId, lead.campaign_id, lead.id, opts.userId,
      `Hunter.io mailbox check for ${email}: ${status}`.slice(0, 500),
      JSON.stringify({ provider: 'hunter', email, status, mailboxStatus, mailboxResult, score, acceptAll }),
    ],
  ).catch(() => undefined);

  const verification: MailboxVerification = {
    email, status, reason, roleBased: local.roleBased, freeEmail: local.freeEmail,
    provider: 'hunter', mailboxStatus, mailboxResult, score, acceptAll, smtpCheck, checkedAt,
  };
  return { lead: updated.rows[0] ?? { ...lead, contact_email: email, email_status: status, email_verified_at: checkedAt, email_status_note: reason }, verification };
}

async function fetchListcleanVerification(
  email: string,
  key: string,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 20_000,
): Promise<ListcleanVerifyData> {
  const url = `https://api.listclean.xyz/v1/verify/email/${encodeURIComponent(email)}`;
  let res: Response;
  try {
    res = await fetchImpl(url, {
      headers: { Accept: 'application/json', 'X-Auth-Token': key },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err: unknown) {
    throw new EnrichmentError(502, 'ENRICHMENT_UNAVAILABLE', `Could not reach Listclean: ${err instanceof Error ? err.message : 'network error'}`);
  }
  if (res.status === 401 || res.status === 403) {
    throw new EnrichmentError(502, 'ENRICHMENT_AUTH_FAILED', 'Listclean rejected the API key. Update it in Growth → Playbook.');
  }
  if (res.status === 429) {
    throw new EnrichmentError(502, 'ENRICHMENT_RATE_LIMITED', 'Listclean rate limit or credit limit reached. Check your Listclean account credits.');
  }
  if (!res.ok) {
    throw new EnrichmentError(502, 'ENRICHMENT_SEARCH_FAILED', `Listclean returned HTTP ${res.status}.`);
  }
  let body: { success?: number; message?: string; data?: ListcleanVerifyData };
  try {
    body = await res.json() as { success?: number; message?: string; data?: ListcleanVerifyData };
  } catch {
    throw new EnrichmentError(502, 'ENRICHMENT_INVALID_RESPONSE', 'Listclean returned an invalid response.');
  }
  if (body.success === 0) {
    throw new EnrichmentError(502, 'ENRICHMENT_SEARCH_FAILED', `Listclean returned an error: ${String(body.message || 'verification failed').slice(0, 160)}`);
  }
  return body.data ?? {};
}

function mapListcleanVerification(
  local: { roleBased: boolean; freeEmail: boolean },
  data: ListcleanVerifyData,
): { status: EmailStatus; reason: string; mailboxStatus: string | null; remarks: string; roleBased: boolean; freeEmail: boolean; mxFound: boolean | null } {
  const mailboxStatus = data.status ? String(data.status).trim().toLowerCase() : null;
  const remarks = data.remarks ? String(data.remarks).trim().slice(0, 180) : '';
  const roleBased = local.roleBased || data.role_based === true;
  const freeEmail = local.freeEmail || data.free_email === true;
  const mxFound = typeof data.mx_found === 'boolean' ? data.mx_found : null;
  const note = remarks ? ` (${remarks})` : '';
  let status: EmailStatus;
  let reason: string;
  if (mailboxStatus === 'dirty' || data.disposable === true || mxFound === false) {
    status = 'invalid';
    reason = `Listclean mailbox check: this specific mailbox is undeliverable and would likely bounce${note}.`;
  } else if (mailboxStatus === 'clean') {
    status = roleBased ? 'role_based' : 'valid';
    reason = roleBased
      ? `Listclean mailbox check: shared role inbox appeared deliverable${freeEmail ? ' (free inbox)' : ''}.`
      : `Listclean mailbox check: mailbox appeared deliverable${freeEmail ? ' (free inbox, valid for a small business)' : ''}.`;
  } else if (mailboxStatus === 'error') {
    status = 'unknown';
    reason = `Listclean mailbox check failed${remarks ? `: ${remarks}` : ''}. Treat as risky and try again later.`;
  } else {
    status = 'unknown';
    reason = `Listclean could not confirm this specific mailbox${note}. Treat as risky: sending may bounce.`;
  }
  return { status, reason, mailboxStatus, remarks, roleBased, freeEmail, mxFound };
}

/**
 * Optional mailbox-level check through Listclean's Email Verification API.
 * Uses the workspace's own Listclean key and pay-as-you-go credits only on
 * explicit click. Listclean probes the specific mailbox via SMTP/MX and
 * returns clean, dirty, unknown, or error.
 */
export async function verifyLeadMailboxWithListclean(
  pg: Db,
  opts: {
    accountId: string; workspaceId: string | null; userId: string; leadId: string;
    fetchImpl?: typeof fetch; timeoutMs?: number;
    verifyImpl?: typeof verifyEmailAddress;
  },
): Promise<{ lead: Record<string, unknown>; verification: MailboxVerification }> {
  const leadRes = await pg.query<{ id: string; campaign_id: string; contact_email: string | null }>(
    `SELECT id, campaign_id, contact_email FROM outreach_leads
     WHERE id = $1::uuid AND account_id = $2 AND workspace_id IS NOT DISTINCT FROM $3::uuid LIMIT 1`,
    [opts.leadId, opts.accountId, opts.workspaceId],
  );
  const lead = leadRes.rows[0];
  if (!lead) throw new EnrichmentError(404, 'OUTREACH_LEAD_NOT_FOUND', 'Lead not found');
  const email = String(lead.contact_email ?? '').trim().toLowerCase();
  if (!email) throw new EnrichmentError(422, 'OUTREACH_EMAIL_MISSING', 'Add a business email before checking the mailbox.');
  const stored = await loadStored(pg, opts.workspaceId);
  const key = decodeKey(stored, 'listclean');
  if (!key || stored.listclean?.enabled !== true) {
    throw new EnrichmentError(422, 'ENRICHMENT_NOT_CONFIGURED', 'Connect and enable Listclean in Growth → Playbook before running a paid mailbox check.');
  }
  const local = await (opts.verifyImpl ?? verifyEmailAddress)(email);
  if (local.status === 'invalid') {
    throw new EnrichmentError(422, 'OUTREACH_EMAIL_INVALID', local.reason);
  }

  const checkedAt = new Date().toISOString();
  const mapped = mapListcleanVerification(local, await fetchListcleanVerification(email, key, opts.fetchImpl, opts.timeoutMs));
  const { status, reason, mailboxStatus, remarks, roleBased, freeEmail, mxFound } = mapped;
  const updated = await pg.query<Record<string, unknown>>(
    `UPDATE outreach_leads
     SET email_status = $2, email_verified_at = NOW(), email_status_note = $3, updated_at = NOW()
     WHERE id = $1::uuid AND account_id = $4
     RETURNING *`,
    [lead.id, status, reason.slice(0, 500), opts.accountId],
  );
  await pg.query(
    `INSERT INTO outreach_activities (account_id, workspace_id, campaign_id, lead_id, actor_user_id, type, detail, metadata)
     VALUES ($1, $2, $3, $4, $5, 'email.mailbox_verified', $6, $7::jsonb)`,
    [
      opts.accountId, opts.workspaceId, lead.campaign_id, lead.id, opts.userId,
      `Listclean mailbox check for ${email}: ${status}`.slice(0, 500),
      JSON.stringify({ provider: 'listclean', email, status, mailboxStatus, remarks, freeEmail, mxFound }),
    ],
  ).catch(() => undefined);

  const verification: MailboxVerification = {
    email, status, reason, roleBased, freeEmail,
    provider: 'listclean', mailboxStatus, mailboxResult: null, score: null, acceptAll: false,
    smtpCheck: null, remarks: remarks || null, mxFound, checkedAt,
  };
  return { lead: updated.rows[0] ?? { ...lead, contact_email: email, email_status: status, email_verified_at: checkedAt, email_status_note: reason }, verification };
}

/**
 * Run a paid mailbox check with the requested provider, or pick the enabled
 * provider automatically when only one is configured. If both are enabled and
 * no provider is specified, Hunter.io stays the default unless the caller
 * chooses Listclean explicitly.
 */
export async function verifyLeadMailbox(
  pg: Db,
  opts: {
    accountId: string; workspaceId: string | null; userId: string; leadId: string;
    provider?: string | null;
    fetchImpl?: typeof fetch; timeoutMs?: number;
    verifyImpl?: typeof verifyEmailAddress;
  },
): Promise<{ lead: Record<string, unknown>; verification: MailboxVerification }> {
  const requested = opts.provider?.trim().toLowerCase() || '';
  if (requested && requested !== 'hunter' && requested !== 'listclean') {
    throw new EnrichmentError(422, 'MAILBOX_PROVIDER_INVALID', 'Choose Hunter.io or Listclean for the mailbox check.');
  }
  if (requested === 'hunter') return verifyLeadMailboxWithHunter(pg, opts);
  if (requested === 'listclean') return verifyLeadMailboxWithListclean(pg, opts);
  const stored = await loadStored(pg, opts.workspaceId);
  const hunterEnabled = stored.hunter?.enabled === true && Boolean(decodeKey(stored, 'hunter'));
  const listcleanEnabled = stored.listclean?.enabled === true && Boolean(decodeKey(stored, 'listclean'));
  if (hunterEnabled) return verifyLeadMailboxWithHunter(pg, opts);
  if (listcleanEnabled) return verifyLeadMailboxWithListclean(pg, opts);
  throw new EnrichmentError(422, 'ENRICHMENT_NOT_CONFIGURED', 'Connect and enable Hunter.io or Listclean in Growth → Playbook before running a paid mailbox check.');
}

export interface BulkCleanResult {
  processed: number;
  valid: number;
  role_based: number;
  unknown: number;
  invalid: number;
  results: Array<{ leadId: string; email: string; status: EmailStatus; reason: string }>;
}

/**
 * Bulk-clean up to 10 unsent leads using the workspace's Listclean credits.
 * Skips leads that are already verified valid/role-based or invalid; runs on
 * explicit admin click only. Local-invalid emails do not spend provider credits.
 */
export async function cleanUnsentLeadsWithListclean(
  pg: Db,
  opts: {
    accountId: string; workspaceId: string | null; userId: string;
    campaignId?: string | null; limit?: number;
    fetchImpl?: typeof fetch; timeoutMs?: number;
    verifyImpl?: typeof verifyEmailAddress;
  },
): Promise<BulkCleanResult> {
  const stored = await loadStored(pg, opts.workspaceId);
  const key = decodeKey(stored, 'listclean');
  if (!key || stored.listclean?.enabled !== true) {
    throw new EnrichmentError(422, 'ENRICHMENT_NOT_CONFIGURED', 'Connect and enable Listclean in Growth → Playbook before cleaning leads.');
  }
  const limit = Math.max(1, Math.min(10, Math.floor(Number(opts.limit) || 10)));
  const campaignId = opts.campaignId || null;
  const leadRes = await pg.query<{ id: string; campaign_id: string; contact_email: string }>(
    `SELECT id, campaign_id, contact_email FROM outreach_leads
     WHERE account_id = $1 AND workspace_id IS NOT DISTINCT FROM $2::uuid
       AND contact_email IS NOT NULL AND btrim(contact_email) <> ''
       AND status IN ('new', 'researching', 'qualified', 'approved')
       AND (email_status IS NULL OR email_status = 'unknown')
       AND ($3::uuid IS NULL OR campaign_id = $3::uuid)
     ORDER BY updated_at DESC
     LIMIT $4`,
    [opts.accountId, opts.workspaceId, campaignId, limit],
  );
  const leads = leadRes.rows;
  if (leads.length === 0) {
    return { processed: 0, valid: 0, role_based: 0, unknown: 0, invalid: 0, results: [] };
  }
  const fetchImpl = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 20_000;
  const verifyImpl = opts.verifyImpl ?? verifyEmailAddress;
  const results: BulkCleanResult['results'] = [];
  for (let i = 0; i < leads.length; i += 4) {
    const batch = leads.slice(i, i + 4);
    const mapped = await Promise.all(batch.map(async (lead) => {
      const email = lead.contact_email.trim().toLowerCase();
      const local = await verifyImpl(email);
      if (local.status === 'invalid') {
        await pg.query(
          `UPDATE outreach_leads SET email_status = 'invalid', email_verified_at = NOW(), email_status_note = $2, updated_at = NOW()
           WHERE id = $1 AND account_id = $3`,
          [lead.id, local.reason.slice(0, 500), opts.accountId],
        );
        return { leadId: lead.id, email, status: 'invalid' as EmailStatus, reason: local.reason };
      }
      const listclean = mapListcleanVerification(local, await fetchListcleanVerification(email, key, fetchImpl, timeoutMs));
      await pg.query(
        `UPDATE outreach_leads SET email_status = $2, email_verified_at = NOW(), email_status_note = $3, updated_at = NOW()
         WHERE id = $1 AND account_id = $4`,
        [lead.id, listclean.status, listclean.reason.slice(0, 500), opts.accountId],
      );
      return { leadId: lead.id, email, status: listclean.status, reason: listclean.reason };
    }));
    results.push(...mapped);
  }
  const counts = { valid: 0, role_based: 0, unknown: 0, invalid: 0 };
  for (const r of results) counts[r.status] += 1;
  await pg.query(
    `INSERT INTO outreach_activities (account_id, workspace_id, campaign_id, actor_user_id, type, detail, metadata)
     VALUES ($1, $2, $3, $4, 'provider.listclean_cleaned', $5, $6::jsonb)`,
    [
      opts.accountId, opts.workspaceId, leads[0]?.campaign_id ?? campaignId, opts.userId,
      `Listclean bulk-cleaned ${results.length} lead${results.length === 1 ? '' : 's'} (${counts.valid} valid, ${counts.role_based} role, ${counts.unknown} unknown, ${counts.invalid} invalid)`.slice(0, 500),
      JSON.stringify({ provider: 'listclean', processed: results.length, ...counts }),
    ],
  ).catch(() => undefined);
  return { processed: results.length, ...counts, results };
}

const LISTCLEAN_EMAIL_RE = /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i;

export interface ListcleanBatchJob {
  id: string;
  provider: 'listclean';
  kind: 'bulk_clean';
  status: 'submitted' | 'processing' | 'completed' | 'failed';
  externalId: string | null;
  emailCount: number;
  summary: Record<string, number>;
  error: string | null;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
}

interface ProviderJobRow {
  id: string;
  account_id: string;
  workspace_id: string | null;
  provider: string;
  kind: string;
  campaign_id: string | null;
  status: string;
  external_id: string | null;
  email_count: number;
  lead_ids: string[];
  emails: string[];
  summary: Record<string, number>;
  error: string | null;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
}

function publicListcleanJob(row: ProviderJobRow): ListcleanBatchJob {
  return {
    id: row.id,
    provider: 'listclean',
    kind: 'bulk_clean',
    status: (['submitted', 'processing', 'completed', 'failed'].includes(row.status) ? row.status : 'processing') as ListcleanBatchJob['status'],
    externalId: row.external_id ?? null,
    emailCount: Number(row.email_count ?? 0),
    summary: row.summary && typeof row.summary === 'object' ? row.summary : {},
    error: row.error ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    completedAt: row.completed_at ?? null,
  };
}

async function listcleanRequest(
  url: string,
  key: string,
  opts: { fetchImpl?: typeof fetch; timeoutMs?: number; method?: string; body?: string; contentType?: string } = {},
): Promise<Response> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 20_000;
  let res: Response;
  try {
    res = await fetchImpl(url, {
      method: opts.method ?? 'GET',
      headers: {
        Accept: 'application/json',
        'X-Auth-Token': key,
        ...(opts.contentType ? { 'Content-Type': opts.contentType } : {}),
      },
      ...(opts.body !== undefined ? { body: opts.body } : {}),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err: unknown) {
    throw new EnrichmentError(502, 'ENRICHMENT_UNAVAILABLE', `Could not reach Listclean: ${err instanceof Error ? err.message : 'network error'}`);
  }
  if (res.status === 401 || res.status === 403) {
    throw new EnrichmentError(502, 'ENRICHMENT_AUTH_FAILED', 'Listclean rejected the API key. Update it in Growth → Playbook.');
  }
  if (res.status === 429) {
    throw new EnrichmentError(502, 'ENRICHMENT_RATE_LIMITED', 'Listclean rate limit or credit limit reached. Check your Listclean account credits.');
  }
  if (!res.ok) throw new EnrichmentError(502, 'ENRICHMENT_SEARCH_FAILED', `Listclean returned HTTP ${res.status}.`);
  return res;
}

export async function startListcleanBatchClean(
  pg: Db,
  opts: {
    accountId: string; workspaceId: string | null; userId: string;
    campaignId?: string | null; limit?: number;
    fetchImpl?: typeof fetch; timeoutMs?: number;
  },
): Promise<ListcleanBatchJob> {
  const stored = await loadStored(pg, opts.workspaceId);
  const key = decodeKey(stored, 'listclean');
  if (!key || stored.listclean?.enabled !== true) {
    throw new EnrichmentError(422, 'ENRICHMENT_NOT_CONFIGURED', 'Connect and enable Listclean in Growth → Playbook before starting a batch clean.');
  }
  const limit = Math.max(1, Math.min(3000, Math.floor(Number(opts.limit) || 500)));
  const campaignId = opts.campaignId || null;
  const leadRes = await pg.query<{ id: string; contact_email: string }>(
    `SELECT id, contact_email FROM outreach_leads
     WHERE account_id = $1 AND workspace_id IS NOT DISTINCT FROM $2::uuid
       AND contact_email IS NOT NULL AND btrim(contact_email) <> ''
       AND status IN ('new', 'researching', 'qualified', 'approved')
       AND (email_status IS NULL OR email_status = 'unknown')
       AND ($3::uuid IS NULL OR campaign_id = $3::uuid)
     ORDER BY updated_at DESC
     LIMIT $4`,
    [opts.accountId, opts.workspaceId, campaignId, limit],
  );
  const leads = leadRes.rows;
  const emails: string[] = [];
  const seen = new Set<string>();
  for (const lead of leads) {
    const email = lead.contact_email.trim().toLowerCase();
    if (seen.has(email)) continue;
    seen.add(email);
    emails.push(email);
  }
  const inserted = await pg.query<ProviderJobRow>(
    `INSERT INTO outreach_provider_jobs
       (account_id, workspace_id, provider, kind, campaign_id, created_by, status, email_count, lead_ids, emails)
     VALUES ($1, $2, 'listclean', 'bulk_clean', $3, $4, 'submitted', $5, $6::jsonb, $7::jsonb)
     RETURNING *`,
    [opts.accountId, opts.workspaceId, campaignId, opts.userId, emails.length, JSON.stringify(leads.map((l) => l.id)), JSON.stringify(emails)],
  );
  let job = inserted.rows[0];
  if (emails.length === 0) {
    const done = await pg.query<ProviderJobRow>(
      `UPDATE outreach_provider_jobs
       SET status = 'completed', summary = $2::jsonb, completed_at = NOW(), updated_at = NOW()
       WHERE id = $1 RETURNING *`,
      [job.id, JSON.stringify({ total: 0, valid: 0, role_based: 0, unknown: 0, invalid: 0 }),],
    );
    return publicListcleanJob(done.rows[0] ?? { ...job, status: 'completed' });
  }
  try {
    const res = await listcleanRequest('https://api.listclean.xyz/v1/verify/email/batch/', key, {
      fetchImpl: opts.fetchImpl, timeoutMs: opts.timeoutMs, method: 'POST', contentType: 'application/json',
      body: JSON.stringify({ filename: `convocx-${job.id.slice(0, 8)}.csv`, emails }),
    });
    let body: { success?: number; message?: string; data?: { list_id?: number | string } };
    try { body = await res.json() as { success?: number; message?: string; data?: { list_id?: number | string } }; } catch {
      throw new EnrichmentError(502, 'ENRICHMENT_INVALID_RESPONSE', 'Listclean returned an invalid batch response.');
    }
    if (body.success === 0 || body.data?.list_id === undefined) {
      throw new EnrichmentError(502, 'ENRICHMENT_SEARCH_FAILED', `Listclean batch failed: ${String(body.message || 'missing list id').slice(0, 160)}`);
    }
    const updated = await pg.query<ProviderJobRow>(
      `UPDATE outreach_provider_jobs
       SET status = 'processing', external_id = $2, updated_at = NOW()
       WHERE id = $1 RETURNING *`,
      [job.id, String(body.data.list_id)],
    );
    job = updated.rows[0] ?? { ...job, status: 'processing', external_id: String(body.data.list_id) };
    return publicListcleanJob(job);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Listclean batch start failed';
    await pg.query(
      `UPDATE outreach_provider_jobs SET status = 'failed', error = $2, updated_at = NOW() WHERE id = $1`,
      [job.id, message.slice(0, 500)],
    ).catch(() => undefined);
    throw err;
  }
}

function collectEmailsFromResult(value: unknown, out: Set<string>): void {
  if (typeof value === 'string') {
    const email = value.trim().toLowerCase();
    if (LISTCLEAN_EMAIL_RE.test(email)) out.add(email);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectEmailsFromResult(item, out);
    return;
  }
  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (typeof v === 'string' && /^(?:email|email_address|address|value|mail)$/i.test(k)) {
        const email = v.trim().toLowerCase();
        if (LISTCLEAN_EMAIL_RE.test(email)) out.add(email);
      } else {
        collectEmailsFromResult(v, out);
      }
    }
  }
}

export async function pollListcleanBatchJob(
  pg: Db,
  opts: { accountId: string; workspaceId: string | null; jobId: string; fetchImpl?: typeof fetch; timeoutMs?: number },
): Promise<ListcleanBatchJob> {
  const jobRes = await pg.query<ProviderJobRow>(
    `SELECT * FROM outreach_provider_jobs
     WHERE id = $1 AND account_id = $2 AND workspace_id IS NOT DISTINCT FROM $3::uuid AND provider = 'listclean' LIMIT 1`,
    [opts.jobId, opts.accountId, opts.workspaceId],
  );
  const job = jobRes.rows[0];
  if (!job) throw new EnrichmentError(404, 'PROVIDER_JOB_NOT_FOUND', 'Batch cleaning job not found.');
  if (job.status === 'completed' || job.status === 'failed') return publicListcleanJob(job);
  if (!job.external_id) {
    const failed = await pg.query<ProviderJobRow>(
      `UPDATE outreach_provider_jobs SET status = 'failed', error = 'Missing Listclean list id', updated_at = NOW() WHERE id = $1 RETURNING *`,
      [job.id],
    );
    return publicListcleanJob(failed.rows[0] ?? { ...job, status: 'failed' });
  }
  const stored = await loadStored(pg, opts.workspaceId);
  const key = decodeKey(stored, 'listclean');
  if (!key) throw new EnrichmentError(422, 'ENRICHMENT_NOT_CONFIGURED', 'Listclean is not configured for this workspace.');

  const statusRes = await listcleanRequest(`https://api.listclean.xyz/v1/lists/${encodeURIComponent(job.external_id)}`, key, {
    fetchImpl: opts.fetchImpl, timeoutMs: opts.timeoutMs,
  });
  let statusBody: { success?: number; data?: Array<{ list_id?: number | string; status?: string }> };
  try { statusBody = await statusRes.json() as { success?: number; data?: Array<{ list_id?: number | string; status?: string }> }; } catch {
    throw new EnrichmentError(502, 'ENRICHMENT_INVALID_RESPONSE', 'Listclean returned an invalid list status.');
  }
  const listInfo = (statusBody.data ?? []).find((x) => String(x.list_id) === String(job.external_id)) ?? statusBody.data?.[0];
  const remoteStatus = String(listInfo?.status ?? '').toUpperCase();
  if (remoteStatus !== 'COMPLETED') {
    const updated = await pg.query<ProviderJobRow>(
      `UPDATE outreach_provider_jobs SET status = 'processing', updated_at = NOW() WHERE id = $1 RETURNING *`,
      [job.id],
    );
    return publicListcleanJob(updated.rows[0] ?? { ...job, status: 'processing' });
  }

  const buckets: Record<'clean' | 'dirty' | 'unknown', Set<string>> = { clean: new Set(), dirty: new Set(), unknown: new Set() };
  for (const type of ['clean', 'dirty', 'unknown'] as const) {
    const dl = await listcleanRequest(`https://api.listclean.xyz/v1/downloads/json/${encodeURIComponent(job.external_id)}/${type}`, key, {
      fetchImpl: opts.fetchImpl, timeoutMs: opts.timeoutMs,
    });
    let body: unknown;
    try { body = await dl.json(); } catch {
      throw new EnrichmentError(502, 'ENRICHMENT_INVALID_RESPONSE', `Listclean returned invalid ${type} results.`);
    }
    collectEmailsFromResult(body, buckets[type]);
  }
  const leadIds = Array.isArray(job.lead_ids) ? job.lead_ids : [];
  const leadRes = await pg.query<{ id: string; contact_email: string }>(
    `SELECT id, contact_email FROM outreach_leads
     WHERE account_id = $1 AND id = ANY($2::uuid[])`,
    [opts.accountId, leadIds],
  );
  const counts = { valid: 0, role_based: 0, unknown: 0, invalid: 0 };
  for (const lead of leadRes.rows) {
    const email = lead.contact_email.trim().toLowerCase();
    let status: 'valid' | 'invalid' | 'unknown';
    let note: string;
    if (buckets.clean.has(email)) {
      status = 'valid';
      note = 'Listclean batch check: mailbox appeared deliverable.';
    } else if (buckets.dirty.has(email)) {
      status = 'invalid';
      note = 'Listclean batch check: mailbox is undeliverable and would likely bounce.';
    } else {
      status = 'unknown';
      note = 'Listclean batch check could not confirm this mailbox. Treat as risky: sending may bounce.';
    }
    await pg.query(
      `UPDATE outreach_leads SET email_status = $2, email_verified_at = NOW(), email_status_note = $3, updated_at = NOW()
       WHERE id = $1 AND account_id = $4`,
      [lead.id, status, note, opts.accountId],
    );
    counts[status] += 1;
  }
  const summary = { total: job.emails?.length ?? job.email_count, ...counts, matchedLeads: leadRes.rows.length };
  const completed = await pg.query<ProviderJobRow>(
    `UPDATE outreach_provider_jobs
     SET status = 'completed', summary = $2::jsonb, error = NULL, completed_at = NOW(), updated_at = NOW()
     WHERE id = $1 RETURNING *`,
    [job.id, JSON.stringify(summary)],
  );
  await pg.query(
    `INSERT INTO outreach_activities (account_id, workspace_id, campaign_id, actor_user_id, type, detail, metadata)
     VALUES ($1, $2, $3, NULL, 'provider.listclean_batch_cleaned', $4, $5::jsonb)`,
    [
      opts.accountId, opts.workspaceId, job.campaign_id,
      `Listclean batch clean completed for ${summary.total} email${summary.total === 1 ? '' : 's'} (${counts.valid} valid, ${counts.unknown} unknown, ${counts.invalid} invalid)`.slice(0, 500),
      JSON.stringify({ jobId: job.id, ...summary }),
    ],
  ).catch(() => undefined);
  return publicListcleanJob(completed.rows[0] ?? { ...job, status: 'completed', summary, completed_at: new Date().toISOString() });
}

/** Background worker: refresh pending Listclean batch jobs. */
export async function processPendingListcleanJobs(
  pg: Db,
  opts: { limit?: number } = {},
): Promise<{ checked: number; completed: number }> {
  const limit = Math.max(1, Math.min(20, Number(opts.limit) || 5));
  const { rows } = await pg.query<{ id: string; account_id: string; workspace_id: string | null }>(
    `SELECT id, account_id, workspace_id FROM outreach_provider_jobs
     WHERE provider = 'listclean' AND kind = 'bulk_clean' AND status IN ('submitted', 'processing')
       AND updated_at < NOW() - INTERVAL '5 seconds'
     ORDER BY created_at ASC LIMIT $1`,
    [limit],
  );
  let completed = 0;
  for (const row of rows) {
    try {
      const res = await pollListcleanBatchJob(pg, { accountId: row.account_id, workspaceId: row.workspace_id, jobId: row.id });
      if (res.status === 'completed') completed += 1;
    } catch { /* retry next tick */ }
  }
  return { checked: rows.length, completed };
}
