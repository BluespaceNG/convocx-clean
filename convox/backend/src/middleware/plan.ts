import { Response, NextFunction } from 'express';
import { AuthenticatedRequest, PLAN_LEVEL } from './types';
import { PlanTier } from '../services/paystack';

export function requirePlan(...tiers: PlanTier[]) {
  const minLevel = Math.min(...tiers.map((t) => PLAN_LEVEL[t]));

  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    if (!req.auth) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }

    if (req.auth.plan.status !== 'active') {
      res.status(402).json({
        error: 'Subscription required',
        currentPlan: req.auth.plan.tier,
        status: req.auth.plan.status,
      });
      return;
    }

    if (req.auth.plan.level < minLevel) {
      res.status(402).json({
        error: 'Plan upgrade required',
        currentPlan: req.auth.plan.tier,
        requiredTier: tiers[tiers.length - 1],
      });
      return;
    }

    next();
  };
}

export function requireActivePlan() {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    if (!req.auth) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }

    if (req.auth.plan.status !== 'active') {
      res.status(402).json({
        error: 'Active subscription required',
        currentPlan: req.auth.plan.tier,
        status: req.auth.plan.status,
      });
      return;
    }

    next();
  };
}
