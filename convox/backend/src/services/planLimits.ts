/**
 * DB-backed plan limits.
 *
 * enterprise_plans.limits (jsonb) is the super-admin-editable source for
 * per-tier limits; PLAN_LIMITS constants are the defaults/fallback. Stored
 * shape: { channels, users, conversationsPerDay, features } where a null
 * numeric limit means unlimited (JSON has no Infinity).
 *
 * Cached 60s per tier; any DB/shape problem falls back to defaults so a
 * broken plans row can never lock tenants out of enforcement paths.
 */
import type { Pool } from 'pg';
import { PLAN_LIMITS } from '../middleware/types';

export type PlanTierKey = keyof typeof PLAN_LIMITS;
export type PlanLimits = (typeof PLAN_LIMITS)[PlanTierKey];

const CACHE_TTL_MS = 60_000;
const cache = new Map<string, { at: number; limits: PlanLimits }>();

export function clearPlanLimitsCacheForTests(): void {
  cache.clear();
}

function normalizeLimit(value: unknown, fallback: number): number {
  if (value === null || value === undefined || value === '' || value === 'unlimited' || value === -1) return Infinity;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

export async function getPlanLimits(pg: Pool, tier: string): Promise<PlanLimits> {
  const defaults = PLAN_LIMITS[tier as PlanTierKey] ?? PLAN_LIMITS.starter;
  const hit = cache.get(tier);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.limits;
  try {
    const { rows } = await pg.query<{ limits: Record<string, unknown> | null }>(
      'SELECT limits FROM enterprise_plans WHERE tier = $1 AND active = true LIMIT 1',
      [tier],
    );
    const stored = rows[0]?.limits;
    if (!stored || typeof stored !== 'object') {
      cache.set(tier, { at: Date.now(), limits: defaults });
      return defaults;
    }
    const merged: PlanLimits = {
      ...defaults,
      channels: normalizeLimit(stored.channels, defaults.channels),
      users: normalizeLimit(stored.users, defaults.users),
      conversationsPerDay: normalizeLimit(stored.conversationsPerDay, defaults.conversationsPerDay),
      features: Array.isArray(stored.features) ? (stored.features as string[]) : defaults.features,
    };
    cache.set(tier, { at: Date.now(), limits: merged });
    return merged;
  } catch {
    return defaults;
  }
}
