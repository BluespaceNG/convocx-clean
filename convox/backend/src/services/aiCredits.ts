/**
 * AI credits metering (plan limit `aiCredits`, monthly per workspace).
 *
 * Each AI-assist call consumes 1 credit. The counter lives in
 * ai_credit_usage (migration 035), keyed by workspace + YYYY-MM (UTC).
 * Enforcement is check-then-increment: at the limit the call is refused
 * with 'exhausted' BEFORE any provider spend. Unlimited (Infinity) and
 * unprovisioned workspaces (no workspace id) skip metering.
 */
import type { Pool } from 'pg';
import { logger } from '../config/logger';

export type AiCreditVerdict = 'ok' | 'exhausted';

export function currentAiMonth(now = new Date()): string {
  return now.toISOString().slice(0, 7);
}

export async function consumeAiCredit(
  pg: Pool,
  workspaceId: string | null,
  limit: number,
): Promise<AiCreditVerdict> {
  if (!workspaceId || limit === Infinity) return 'ok';
  const month = currentAiMonth();
  try {
    const existing = await pg.query<{ credits_used: number }>(
      'SELECT credits_used FROM ai_credit_usage WHERE workspace_id = $1 AND month = $2',
      [workspaceId, month],
    );
    const used = existing.rows[0]?.credits_used ?? 0;
    if (used >= limit) return 'exhausted';
    await pg.query(
      `INSERT INTO ai_credit_usage (workspace_id, month, credits_used)
       VALUES ($1, $2, 1)
       ON CONFLICT (workspace_id, month)
       DO UPDATE SET credits_used = ai_credit_usage.credits_used + 1, updated_at = NOW()`,
      [workspaceId, month],
    );
    return 'ok';
  } catch (err) {
    // Metering must never hard-break AI when the table lags a deploy:
    // migrations run at boot, so a failure here is transient infra noise.
    logger.warn({ err, workspaceId }, 'AI credit metering failed; allowing call');
    return 'ok';
  }
}

export async function getAiCreditsUsed(pg: Pool, workspaceId: string | null): Promise<number> {
  if (!workspaceId) return 0;
  try {
    const { rows } = await pg.query<{ credits_used: number }>(
      'SELECT credits_used FROM ai_credit_usage WHERE workspace_id = $1 AND month = $2',
      [workspaceId, currentAiMonth()],
    );
    return rows[0]?.credits_used ?? 0;
  } catch {
    return 0;
  }
}
