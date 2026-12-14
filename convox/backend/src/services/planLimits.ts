/**
 * DB-backed plan limits.
 *
 * enterprise_plans.limits (jsonb) is the super-admin-editable source for
 * per-tier limits; PLAN_LIMITS constants are the defaults/fallback. Stored
 * shape: { channels, users, conversationsPerDay, departments, templates,
 * aiCredits, features } where a null numeric limit means unlimited (JSON
 * has no Infinity) and an ABSENT key means "use the built-in default"
 * (partial DB rows must not silently uncap a dimension).
 *
 * Feature toggles (limits.features, enforced at creation points):
 * api_access (API tokens), webhooks (outgoing webhooks), campaigns,
 * csat (CSAT config), ai_assist (AI endpoints; also metered by aiCredits).
 * Catalog mirrors Mixpost Enterprise's limit resources adapted to an
 * inbox: social accounts -> channels, members -> users, storage/AI-credits
 * -> aiCredits (storage metering is a roadmap item, not yet enforced).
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
  if (value === undefined) return fallback;
  if (value === null || value === '' || value === 'unlimited' || value === -1) return Infinity;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

/** Feature-toggle check: true when the plan includes the feature key. */
export function hasPlanFeature(limits: PlanLimits, feature: string): boolean {
  return Array.isArray(limits.features) && limits.features.includes(feature);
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
      departments: normalizeLimit(stored.departments, defaults.departments),
      templates: normalizeLimit(stored.templates, defaults.templates),
      aiCredits: normalizeLimit(stored.aiCredits, defaults.aiCredits),
      features: Array.isArray(stored.features)
        ? (stored.features as unknown[]).filter((f): f is string => typeof f === 'string')
        : defaults.features,
    };
    cache.set(tier, { at: Date.now(), limits: merged });
    return merged;
  } catch {
    return defaults;
  }
}
