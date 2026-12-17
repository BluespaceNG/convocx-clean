/**
 * Phone & QA data retention.
 *
 * Workspaces can configure how long call history (recordings, transcripts,
 * summaries and QA reviews) is kept via workspace_settings key `phone`:
 *   { "retentionDays": 365 }
 * A value of 0 (or a missing/invalid setting) falls back to the default
 * 365-day retention. Purging deletes complete call records older than the
 * cutoff; child rows (recordings, transcripts, summaries, QA reviews) cascade
 * with the call, and AI memories keep their content with call_id NULL.
 */
import type { Pool } from 'pg';
import { logger } from '../config/logger';

export const DEFAULT_PHONE_RETENTION_DAYS = 365;

export interface PhoneRetentionResult {
  retentionDays: number;
  deletedCalls: number;
  cutoff: string | null;
}

export function normalizeRetentionDays(raw: unknown): number {
  if (raw === null) return DEFAULT_PHONE_RETENTION_DAYS;
  const n = Number(raw);
  if (!Number.isFinite(n)) return DEFAULT_PHONE_RETENTION_DAYS;
  const rounded = Math.floor(n);
  if (rounded === 0) return DEFAULT_PHONE_RETENTION_DAYS;
  return Math.max(1, Math.min(7300, rounded));
}

export async function getPhoneRetentionDays(
  pg: Pool,
  workspaceId: string | null,
): Promise<number> {
  if (!workspaceId) return DEFAULT_PHONE_RETENTION_DAYS;
  try {
    const { rows } = await pg.query<{ value: unknown }>(
      "SELECT value FROM workspace_settings WHERE workspace_id = $1::uuid AND key = 'phone' LIMIT 1",
      [workspaceId],
    );
    let value = rows[0]?.value;
    if (typeof value === 'string') {
      try { value = JSON.parse(value); } catch { value = null; }
    }
    if (value && typeof value === 'object' && 'retentionDays' in value) {
      return normalizeRetentionDays((value as { retentionDays?: unknown }).retentionDays);
    }
    return DEFAULT_PHONE_RETENTION_DAYS;
  } catch {
    return DEFAULT_PHONE_RETENTION_DAYS;
  }
}

/** Delete call records older than the workspace retention window. */
export async function purgeExpiredPhoneData(
  pg: Pool,
  opts: { accountId: string; workspaceId: string | null; now?: Date },
): Promise<PhoneRetentionResult> {
  const retentionDays = await getPhoneRetentionDays(pg, opts.workspaceId);
  const cutoffDate = new Date((opts.now ?? new Date()).getTime() - retentionDays * 24 * 60 * 60 * 1000);
  const cutoff = cutoffDate.toISOString();
  try {
    const { rowCount } = await pg.query(
      `DELETE FROM calls
       WHERE account_id = $1
         AND workspace_id IS NOT DISTINCT FROM $2::uuid
         AND started_at < $3::timestamptz`,
      [opts.accountId, opts.workspaceId, cutoff],
    );
    const deletedCalls = rowCount ?? 0;
    if (deletedCalls > 0) {
      logger.info({ accountId: opts.accountId, workspaceId: opts.workspaceId, retentionDays, deletedCalls }, 'Purged expired phone call data');
    }
    return { retentionDays, deletedCalls, cutoff };
  } catch (err) {
    logger.error({ err, accountId: opts.accountId }, 'Phone retention purge failed');
    throw err;
  }
}
