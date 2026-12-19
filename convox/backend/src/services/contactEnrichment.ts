/**
 * Optional paid contact enrichment provider settings + Hunter.io integration.
 *
 * Workspace admins connect their own Hunter.io API key in Growth → Playbook.
 * The key is encrypted at rest with ENCRYPTION_KEY and never returned to the
 * browser. Searches only run when a user clicks "Find more contacts" and are
 * billed by Hunter.io against that workspace's own Hunter plan.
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
  providers: { hunter: HunterProviderStatus };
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

interface StoredProviders {
  hunter?: { enabled?: boolean; apiKeyEnc?: string };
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

function decodeKey(stored: StoredProviders): string {
  const enc = stored.hunter?.apiKeyEnc;
  if (!enc || typeof enc !== 'string') return '';
  try { return decrypt(enc); } catch { return ''; }
}

export async function getProviderStatus(pg: Db, workspaceId: string | null): Promise<GrowthProvidersStatus> {
  const stored = await loadStored(pg, workspaceId);
  const key = decodeKey(stored);
  return {
    providers: {
      hunter: {
        configured: Boolean(key),
        enabled: stored.hunter?.enabled === true && Boolean(key),
        keyHint: key ? key.slice(-4) : null,
      },
    },
    notes: [
      'Hunter.io is optional and paid. You bring your own Hunter API key; searches use your Hunter plan credits.',
      'Keys are encrypted at rest and never shown again after saving.',
      'No searches run automatically. ConvoCX only calls Hunter when you click Find more contacts on a lead.',
    ],
  };
}

export async function saveProviderSettings(
  pg: Db,
  workspaceId: string | null,
  input: { hunterApiKey?: string; hunterEnabled?: boolean; clearHunterKey?: boolean },
): Promise<GrowthProvidersStatus> {
  if (!workspaceId) throw new EnrichmentError(422, 'WORKSPACE_REQUIRED', 'Select a workspace before saving provider settings.');
  const stored = await loadStored(pg, workspaceId);
  let apiKeyEnc = stored.hunter?.apiKeyEnc;
  if (input.clearHunterKey) apiKeyEnc = undefined;
  const submittedKey = input.hunterApiKey?.trim();
  if (submittedKey) {
    if (submittedKey.length < 10 || submittedKey.length > 300 || /\s/.test(submittedKey)) {
      throw new EnrichmentError(422, 'ENRICHMENT_KEY_INVALID', 'Enter a valid Hunter.io API key.');
    }
    apiKeyEnc = encrypt(submittedKey);
  }
  let enabled = input.hunterEnabled !== undefined ? input.hunterEnabled === true : stored.hunter?.enabled === true;
  if (!apiKeyEnc) enabled = false;
  const next: StoredProviders = {
    ...stored,
    hunter: {
      enabled,
      ...(apiKeyEnc ? { apiKeyEnc } : {}),
    },
  };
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
  const key = decodeKey(stored);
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

export interface HunterMailboxVerification {
  email: string;
  status: EmailStatus;
  reason: string;
  roleBased: boolean;
  freeEmail: boolean;
  provider: 'hunter';
  mailboxStatus: string | null;
  mailboxResult: string | null;
  score: number | null;
  acceptAll: boolean;
  smtpCheck: boolean | null;
  checkedAt: string;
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
): Promise<{ lead: Record<string, unknown>; verification: HunterMailboxVerification }> {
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
  const key = decodeKey(stored);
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

  const verification: HunterMailboxVerification = {
    email, status, reason, roleBased: local.roleBased, freeEmail: local.freeEmail,
    provider: 'hunter', mailboxStatus, mailboxResult, score, acceptAll, smtpCheck, checkedAt,
  };
  return { lead: updated.rows[0] ?? { ...lead, contact_email: email, email_status: status, email_verified_at: checkedAt, email_status_note: reason }, verification };
}
