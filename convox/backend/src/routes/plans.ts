import { Router, Request, Response } from 'express';
import type { Pool } from 'pg';
import { PLAN_LIMITS } from '../middleware/types';
import { PlanTier } from '../services/paystack';

export const plansRouter: Router = Router();

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
plansRouter.get('/', async (req: Request, res: Response) => {
  // DB-managed plans (Enterprise Console) take precedence when present;
  // otherwise fall back to the built-in PLAN_LIMITS pricing.
  try {
    const pg = (req as Request & { app: { locals: { pg?: Pool } } }).app.locals.pg;
    if (pg) {
      const db = await pg.query<{ tier: string; name: string; monthly: string; yearly: string; currency: string; active: boolean; limits: Record<string, unknown>; monthly_discount_percent: number | null; yearly_discount_percent: number | null }>(
        'SELECT tier, name, monthly::text, yearly::text, currency, active, limits, monthly_discount_percent, yearly_discount_percent FROM enterprise_plans WHERE active = TRUE ORDER BY sort_order ASC',
      );
      if (db.rows.length > 0) {
        const discounted = (amount: number, pct: number | null): number =>
          pct ? Math.round(amount * (100 - pct) / 100) : amount;
        res.json({ plans: db.rows.map((r) => ({
          tier: r.tier, name: r.name, monthly: Number(r.monthly), annual: Number(r.yearly), currency: r.currency,
          discountPercentMonthly: r.monthly_discount_percent ?? undefined,
          discountPercentYearly: r.yearly_discount_percent ?? undefined,
          discountedMonthly: discounted(Number(r.monthly), r.monthly_discount_percent),
          discountedAnnual: discounted(Number(r.yearly), r.yearly_discount_percent),
          limits: { ...(PLAN_LIMITS[(r.tier as keyof typeof PLAN_LIMITS)] ?? PLAN_LIMITS.starter), ...(r.limits ?? {}) },
        })) });
        return;
      }
    }
  } catch { /* table may not exist yet — fall through to built-ins */ }

  const plans: Record<PlanTier, {
    tier: PlanTier;
    name: string;
    monthly: number;
    annual: number;
    currency: string;
    limits: typeof PLAN_LIMITS.starter;
  }> = {
    starter: {
      tier: 'starter',
      name: 'Starter',
      monthly: 0,
      annual: 0,
      currency: 'NGN',
      limits: PLAN_LIMITS.starter,
    },
    growth: {
      tier: 'growth',
      name: 'Growth',
      monthly: 7900,
      annual: 79000,
      currency: 'NGN',
      limits: PLAN_LIMITS.growth,
    },
    business: {
      tier: 'business',
      name: 'Business',
      monthly: 19500,
      annual: 195000,
      currency: 'NGN',
      limits: PLAN_LIMITS.business,
    },
    unlimited: {
      tier: 'unlimited',
      name: 'Unlimited',
      monthly: 0,
      annual: 0,
      currency: 'NGN',
      limits: PLAN_LIMITS.unlimited,
    },
  };

  // Return as an array (tier embedded) — the documented contract the
  // frontend (BillingPage) consumes; an object map breaks plans.map().
  res.json({ plans: Object.values(plans) });
});
