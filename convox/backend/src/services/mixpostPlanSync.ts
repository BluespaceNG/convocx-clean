/**
 * Mixpost plan tie-in (shared subscription across the bundle).
 *
 * Mixpost (AllPost) workspaces carry their plan in
 * mixpost_workspaces.generic_subscription_plan_id (+ generic_subscription_free
 * for comped access) referencing mixpost_e_plans. ConvoCX workspaces link to
 * a Mixpost workspace via sso_links.provider_workspace_id.
 *
 * Mapping: MIXPOST_PLAN_MAP env ("starter:Free Plan,growth:Creators,Let…")
 * overrides; otherwise enabled Mixpost plans ranked by monthly_amount:
 * cheapest=starter, next=growth, next=business, highest/top=unlimited.
 * 'unlimited' in ConvoCX maps to the top Mixpost plan + free flag ON (comped,
 * no platform subscription charge), other tiers set free=0.
 *
 * Writes require the least-privilege writer login
 * (MIXPOST_DB_WRITER_USER/PASSWORD, UPDATE on the two generic_subscription_*
 * columns only). Without it, sync reports 'skipped' — ConvoCX assignment
 * still succeeds; the bundle plans simply aren't tied until configured.
 */
import { config } from '../config';
import { logger } from '../config/logger';
import { createMixpostQueryFn } from './allpost';

export type ConvoxTier = 'starter' | 'growth' | 'business' | 'unlimited';
export type MixpostSyncStatus = 'synced' | 'skipped' | 'failed';

export interface MixpostWorkspacePlan {
  workspaceUuid: string;
  planId: number | null;
  planName: string | null;
  monthlyAmount: number | null;
  free: boolean;
}

function envPlanMap(): Record<string, string> {
  const raw = process.env.MIXPOST_PLAN_MAP || '';
  const out: Record<string, string> = {};
  for (const part of raw.split(',')) {
    const [tier, name] = part.split(':').map((s) => s.trim());
    if (tier && name) out[tier] = name;
  }
  return out;
}

async function writerPool() {
  const user = process.env.MIXPOST_DB_WRITER_USER || '';
  const password = process.env.MIXPOST_DB_WRITER_PASSWORD || '';
  if (!user || !password) return null;
  const mysql = await import('mysql2/promise');
  const c = config.allpost.mixpostDb;
  const ssl = c.tlsCa
    ? { ca: c.tlsCa, rejectUnauthorized: c.tlsRejectUnauthorized }
    : { rejectUnauthorized: c.tlsRejectUnauthorized };
  return mysql.createPool({
    host: c.host,
    port: c.port,
    database: c.database,
    user,
    password,
    ssl,
    waitForConnections: true,
    connectionLimit: 1,
  });
}

/** Read the linked Mixpost workspace's current plan (read-only login). */
export async function getMixpostWorkspacePlan(workspaceUuid: string): Promise<MixpostWorkspacePlan | null> {
  try {
    const q = await createMixpostQueryFn();
    const rows = await q(
      `SELECT w.generic_subscription_plan_id AS planId, w.generic_subscription_free AS freeFlag,
              p.name AS planName, p.monthly_amount AS monthlyAmount
       FROM mixpost_workspaces w LEFT JOIN mixpost_e_plans p ON p.id = w.generic_subscription_plan_id
       WHERE w.uuid = ? LIMIT 1`,
      [workspaceUuid],
    );
    const r = rows[0];
    if (!r) return null;
    return {
      workspaceUuid,
      planId: r.planId != null ? Number(r.planId) : null,
      planName: r.planName != null ? String(r.planName) : null,
      monthlyAmount: r.monthlyAmount != null ? Number(r.monthlyAmount) : null,
      free: Number(r.freeFlag ?? 0) === 1,
    };
  } catch (err) {
    logger.warn({ err, workspaceUuid }, 'Mixpost plan lookup failed');
    return null;
  }
}

/** Resolve the Mixpost plan row for a ConvoCX tier (by env map or amount rank). */
async function resolveMixpostPlanId(tier: ConvoxTier): Promise<number | null> {
  const pool = await writerPool();
  if (!pool) return null;
  try {
    const [planRows] = await pool.query(
      'SELECT id, name FROM mixpost_e_plans WHERE enabled = 1 ORDER BY monthly_amount ASC, sort_order ASC',
    ) as [Array<Record<string, unknown>>, unknown];
    const byName = envPlanMap()[tier];
    if (byName) {
      const hit = planRows.find((r) => String(r.name).toLowerCase() === byName.toLowerCase());
      if (hit) return Number(hit.id);
    }
    const rank: Record<ConvoxTier, number> = { starter: 0, growth: 1, business: 2, unlimited: 3 };
    const idx = Math.min(rank[tier], planRows.length - 1);
    const picked = planRows[idx] ?? planRows[planRows.length - 1];
    return picked ? Number(picked.id) : null;
  } finally {
    await pool.end().catch(() => undefined);
  }
}

/** Best-effort write-through of a ConvoCX plan assignment to Mixpost. */
export async function syncPlanToMixpost(workspaceUuid: string, tier: ConvoxTier): Promise<{ status: MixpostSyncStatus; detail?: string }> {
  if (!process.env.MIXPOST_DB_WRITER_USER || !process.env.MIXPOST_DB_WRITER_PASSWORD) {
    return { status: 'skipped', detail: 'Mixpost writer login not configured (MIXPOST_DB_WRITER_*)' };
  }
  const pool = await writerPool();
  if (!pool) return { status: 'skipped', detail: 'Mixpost writer login not configured (MIXPOST_DB_WRITER_*)' };
  try {
    const planId = await resolveMixpostPlanId(tier);
    const free = tier === 'unlimited' ? 1 : 0;
    await pool.query(
      'UPDATE mixpost_workspaces SET generic_subscription_plan_id = ?, generic_subscription_free = ? WHERE uuid = ?',
      [planId, free, workspaceUuid],
    );
    return { status: 'synced' };
  } catch (err) {
    logger.warn({ err, workspaceUuid, tier }, 'Mixpost plan sync failed');
    return { status: 'failed', detail: err instanceof Error ? err.message : 'sync failed' };
  } finally {
    await pool.end().catch(() => undefined);
  }
}
