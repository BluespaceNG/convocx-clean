/**
 * Unified bundle billing: ONE subscription lives in Mixpost (AllPost);
 * ConvoCX derives its effective tier from the linked Mixpost workspace's
 * plan when the workspace is SSO-linked. Local ConvoCX plans still apply
 * to standalone workspaces, and a locally-granted `unlimited` comp always
 * wins (admins comp partners in ConvoCX directly).
 *
 * Mapping mirrors the forward sync (mixpostPlanSync): enabled Mixpost
 * plans ranked by monthly_amount — rank0=starter, rank1=growth,
 * rank2=business, rank3+=unlimited; MIXPOST_PLAN_MAP names win when set;
 * Mixpost free/gratis (generic_subscription_free) maps to unlimited.
 * Cached 60s; any lookup failure falls back to the local account plan so
 * billing outages in MySQL never lock tenants out.
 */
import { logger } from '../config/logger';
import { getMixpostWorkspacePlan, type MixpostWorkspacePlan } from './mixpostPlanSync';

export type EffectiveTier = 'starter' | 'growth' | 'business' | 'unlimited';

const CACHE_TTL_MS = 60_000;
const tierCache = new Map<string, { at: number; tier: EffectiveTier }>();

export function clearPlanResolutionCacheForTests(): void {
  tierCache.clear();
}

export interface MixpostPlanRow {
  id: number;
  name: string;
  monthlyAmount: number;
}

/** Pure mapping: Mixpost plan row → ConvoCX tier (exported for tests). */
export function mapMixpostPlanToTier(
  plans: MixpostPlanRow[],
  current: { planId: number | null; planName: string | null; free: boolean },
  envMap: Record<string, string> = {},
): EffectiveTier {
  if (current.free) return 'unlimited';
  if (!current.planId) return 'starter';
  // Env name map (tier -> Mixpost plan name) wins when it matches.
  for (const [tier, name] of Object.entries(envMap)) {
    const hit = plans.find((p) => p.name.toLowerCase() === name.toLowerCase());
    if (hit && hit.id === current.planId) return tier as EffectiveTier;
  }
  const sorted = [...plans].sort((a, b) => a.monthlyAmount - b.monthlyAmount || a.id - b.id);
  const idx = sorted.findIndex((p) => p.id === current.planId);
  if (idx < 0) return 'starter';
  if (idx === 0) return 'starter';
  if (idx === 1) return 'growth';
  if (idx === 2) return 'business';
  return 'unlimited';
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

async function listEnabledMixpostPlans(): Promise<MixpostPlanRow[]> {
  const { createMixpostQueryFn } = await import('./allpost');
  const q = await createMixpostQueryFn();
  const rows = await q(
    'SELECT id, name, monthly_amount AS monthlyAmount FROM mixpost_e_plans WHERE enabled = 1 ORDER BY monthly_amount ASC, id ASC',
    [],
  );
  return rows.map((r) => ({
    id: Number(r.id),
    name: String(r.name ?? ''),
    monthlyAmount: Number(r.monthlyAmount ?? 0),
  }));
}

/** The linked Mixpost workspace uuid for a ConvoCX account, if any. */
export async function findLinkedMixpostWorkspace(
  pg: { query: (sql: string, params: unknown[]) => Promise<{ rows: Array<Record<string, unknown>> }> },
  accountId: string,
): Promise<string | null> {
  try {
    const { rows } = await pg.query(
      `SELECT sl.provider_workspace_id AS workspace_uuid
       FROM sso_links sl JOIN users u ON u.id = sl.convox_user_id
       WHERE u.account_id = $1 AND sl.provider = 'allpost' AND sl.provider_workspace_id IS NOT NULL
       LIMIT 1`,
      [accountId],
    );
    const v = rows[0]?.workspace_uuid;
    return typeof v === 'string' && v ? v : null;
  } catch {
    return null;
  }
}

/** Effective tier for an account: local comp wins, then Mixpost plan.
 *  Pass `{ bundle: false }` on standalone ConvoCX hosts so linked Mixpost
 *  plans never override the workspace's own local billing tier. */
export async function resolveEffectiveTier(
  pg: { query: (sql: string, params: unknown[]) => Promise<{ rows: Array<Record<string, unknown>> }> },
  accountId: string,
  localTier: string,
  opts?: { bundle?: boolean },
): Promise<EffectiveTier> {
  const fallback = (['starter', 'growth', 'business', 'unlimited'].includes(localTier) ? localTier : 'starter') as EffectiveTier;
  if (fallback === 'unlimited') return 'unlimited';
  if (opts?.bundle === false) return fallback;
  const cached = tierCache.get(accountId);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.tier;
  try {
    const uuid = await findLinkedMixpostWorkspace(pg, accountId);
    if (!uuid) {
      tierCache.set(accountId, { at: Date.now(), tier: fallback });
      return fallback;
    }
    const plan: MixpostWorkspacePlan | null = await getMixpostWorkspacePlan(uuid);
    if (!plan || !plan.planId) {
      tierCache.set(accountId, { at: Date.now(), tier: fallback });
      return fallback;
    }
    const plans = await listEnabledMixpostPlans().catch(() => [] as MixpostPlanRow[]);
    const tier = plan.free
      ? 'unlimited'
      : plans.length > 0
        ? mapMixpostPlanToTier(plans, { planId: plan.planId, planName: plan.planName, free: plan.free }, envPlanMap())
        : fallback;
    tierCache.set(accountId, { at: Date.now(), tier });
    return tier;
  } catch (err) {
    logger.warn({ err, accountId }, 'Unified billing tier resolution failed; using local plan');
    return fallback;
  }
}
