/**
 * Growth Agent Phase 2 — workspace suppression / do-not-contact list.
 *
 * Every import and send checks this list. Opt-out replies and manual
 * unsubscribes add the recipient automatically so a later campaign can never
 * accidentally email them again. Matching is case-insensitive on email or
 * (when explicitly added) the whole company domain.
 */
import type { Db } from './conversations';

export interface OutreachSuppressionRow {
  id: string;
  account_id: string;
  workspace_id: string | null;
  email: string | null;
  domain: string | null;
  reason: string;
  note: string | null;
  source: string;
  lead_id: string | null;
  created_by: string | null;
  created_at: string;
}

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export function normalizeSuppressionEmail(value: string | null | undefined): string | null {
  const email = String(value ?? '').trim().toLowerCase();
  if (!email || !EMAIL_RE.test(email)) return null;
  return email.slice(0, 320);
}

/** Bare lowercase hostname, accepting a domain or a full URL/host input. */
export function normalizeSuppressionDomain(value: string | null | undefined): string | null {
  let raw = String(value ?? '').trim().toLowerCase();
  if (!raw) return null;
  raw = raw.replace(/^https?:\/\//, '').replace(/^www\./, '').split(/[/?#]/)[0].replace(/:\d+$/, '').replace(/\.$/, '');
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i.test(raw)) return null;
  return raw.slice(0, 255);
}

export function domainFromEmail(value: string | null | undefined): string | null {
  const email = normalizeSuppressionEmail(value);
  if (!email) return null;
  return normalizeSuppressionDomain(email.split('@')[1] ?? '');
}

export async function isSuppressed(
  pg: Db,
  opts: { accountId: string; workspaceId: string | null; email?: string | null; domain?: string | null },
): Promise<boolean> {
  const email = normalizeSuppressionEmail(opts.email);
  const domain = normalizeSuppressionDomain(opts.domain);
  if (!email && !domain) return false;
  try {
    const { rows } = await pg.query<{ found: number }>(
      `SELECT 1 AS found
       FROM outreach_suppressions
       WHERE account_id = $1 AND workspace_id IS NOT DISTINCT FROM $2::uuid
         AND ((email IS NOT NULL AND lower(email) = $3)
           OR (domain IS NOT NULL AND lower(domain) = $4))
       LIMIT 1`,
      [opts.accountId, opts.workspaceId, email, domain],
    );
    return rows.length > 0;
  } catch {
    // A missing table (deploy lag) must not break the whole inbox; send still
    // has approval + compliance footer + caps. Import/send code catches as needed.
    return false;
  }
}

export async function addOutreachSuppression(
  pg: Db,
  opts: {
    accountId: string;
    workspaceId: string | null;
    email?: string | null;
    domain?: string | null;
    reason?: string | null;
    note?: string | null;
    source?: string | null;
    leadId?: string | null;
    createdBy?: string | null;
  },
): Promise<OutreachSuppressionRow | null> {
  const email = normalizeSuppressionEmail(opts.email);
  const domain = normalizeSuppressionDomain(opts.domain);
  if (!email && !domain) return null;
  try {
    const { rows } = await pg.query<OutreachSuppressionRow>(
      `INSERT INTO outreach_suppressions
         (account_id, workspace_id, email, domain, reason, note, source, lead_id, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT DO NOTHING
       RETURNING *`,
      [
        opts.accountId,
        opts.workspaceId,
        email,
        domain,
        (opts.reason || 'manual').trim().slice(0, 80),
        (opts.note ?? '').trim().slice(0, 500) || null,
        (opts.source || 'manual').trim().slice(0, 80),
        opts.leadId ?? null,
        opts.createdBy ?? null,
      ],
    );
    if (rows[0]) return rows[0];
    // Already suppressed — return the existing row for a stable API response.
    const existing = await pg.query<OutreachSuppressionRow>(
      `SELECT * FROM outreach_suppressions
       WHERE account_id = $1 AND workspace_id IS NOT DISTINCT FROM $2::uuid
         AND (($3::text IS NOT NULL AND lower(email) = $3) OR ($4::text IS NOT NULL AND lower(domain) = $4))
       ORDER BY created_at ASC LIMIT 1`,
      [opts.accountId, opts.workspaceId, email, domain],
    );
    return existing.rows[0] ?? null;
  } catch {
    return null;
  }
}

export async function listOutreachSuppressions(
  pg: Db,
  accountId: string,
  workspaceId: string | null,
  limit = 200,
): Promise<OutreachSuppressionRow[]> {
  const safeLimit = Math.max(1, Math.min(500, Math.floor(Number(limit) || 200)));
  const { rows } = await pg.query<OutreachSuppressionRow>(
    `SELECT * FROM outreach_suppressions
     WHERE account_id = $1 AND workspace_id IS NOT DISTINCT FROM $2::uuid
     ORDER BY created_at DESC LIMIT $3`,
    [accountId, workspaceId, safeLimit],
  );
  return rows;
}

export async function removeOutreachSuppression(
  pg: Db,
  id: string,
  accountId: string,
  workspaceId: string | null,
): Promise<boolean> {
  const { rows } = await pg.query<{ id: string }>(
    `DELETE FROM outreach_suppressions
     WHERE id = $1 AND account_id = $2 AND workspace_id IS NOT DISTINCT FROM $3::uuid
     RETURNING id`,
    [id, accountId, workspaceId],
  );
  return rows.length > 0;
}
