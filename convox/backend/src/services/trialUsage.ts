/**
 * One free trial per owner, forever (Mixpost TrialUsage parity).
 *
 * A trial is recorded against the owning user the first time one of their
 * workspaces starts on the starter/trial path (registration, or an
 * enterprise-created workspace with that owner). Later workspaces for the
 * same owner get no trial: premium for the trial window is the abuse
 * vector this closes (fresh email → new account → 14 free days, forever).
 */
import type { Pool } from 'pg';
import { logger } from '../config/logger';

type Db = Pool | { query: Pool['query'] };

/** Record a trial start for this owner. Returns true when newly recorded
 *  (the owner was still eligible), false when they already used a trial. */
export async function recordTrialUsage(pg: Db, userId: string, accountId: string): Promise<boolean> {
  try {
    const { rows } = await pg.query<{ user_id: string }>(
      `INSERT INTO trial_usages (user_id, account_id)
       VALUES ($1, $2)
       ON CONFLICT (user_id) DO NOTHING
       RETURNING user_id`,
      [userId, accountId],
    );
    return rows.length > 0;
  } catch (err) {
    logger.warn({ err, userId }, 'Trial usage recording failed; assuming eligible');
    return true;
  }
}

export async function hasUsedTrial(pg: Db, userId: string): Promise<boolean> {
  try {
    const { rows } = await pg.query<{ user_id: string }>(
      'SELECT user_id FROM trial_usages WHERE user_id = $1',
      [userId],
    );
    return rows.length > 0;
  } catch {
    return false;
  }
}
