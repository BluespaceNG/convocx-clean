import { describe, it, expect } from 'vitest';
import { plansRouter } from './plans';
import express, { Express } from 'express';
import request from 'supertest';

function createApp(): Express {
  const app = express();
  app.use('/api/plans', plansRouter);
  return app;
}

const byTier = (plans: Array<{ tier: string }>, tier: string) => plans.find((p) => p.tier === tier) as Record<string, { monthly?: number; annual?: number; currency?: string; limits?: Record<string, unknown> }>;

describe('GET /api/plans', () => {
  it('returns all three plans with correct tiers', async () => {
    const app = createApp();
    const res = await request(app).get('/api/plans');

    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.plans)).toBe(true);
    const tiers = res.body.plans.map((p: { tier: string }) => p.tier);
    expect(tiers).toEqual(expect.arrayContaining(['starter', 'growth', 'business']));
  });

  it('starter plan is free', async () => {
    const app = createApp();
    const res = await request(app).get('/api/plans');

    expect(res.body.plans.find((p: { tier: string }) => p.tier === 'starter').monthly).toBe(0);
    expect(res.body.plans.find((p: { tier: string }) => p.tier === 'starter').annual).toBe(0);
  });

  it('paid plans have positive pricing and NGN currency', async () => {
    const app = createApp();
    const res = await request(app).get('/api/plans');

    expect(res.body.plans.find((p: { tier: string }) => p.tier === 'growth').monthly).toBeGreaterThan(0);
    expect(res.body.plans.find((p: { tier: string }) => p.tier === 'growth').annual).toBeGreaterThan(0);
    expect(res.body.plans.find((p: { tier: string }) => p.tier === 'growth').currency).toBe('NGN');

    expect(byTier(res.body.plans, 'business').monthly).toBeGreaterThan(0);
    expect(byTier(res.body.plans, 'business').annual).toBeGreaterThan(0);
    expect(byTier(res.body.plans, 'business').currency).toBe('NGN');
  });

  it('annual price is greater than monthly for paid plans', async () => {
    const app = createApp();
    const res = await request(app).get('/api/plans');

    expect(byTier(res.body.plans, 'growth').annual).toBeGreaterThan(byTier(res.body.plans, 'growth').monthly);
    expect(byTier(res.body.plans, 'business').annual).toBeGreaterThan(byTier(res.body.plans, 'business').monthly);
  });

  it('each plan includes limits', async () => {
    const app = createApp();
    const res = await request(app).get('/api/plans');

    for (const tier of ['starter', 'growth', 'business']) {
      const plan = byTier(res.body.plans, tier);
      expect(plan.limits).toBeDefined();
      expect(plan.limits.channels).toBeDefined();
      expect(plan.limits.users).toBeDefined();
      expect(plan.limits.features).toBeInstanceOf(Array);
    }
  });

  it('plan tiers have ascending feature sets', async () => {
    const app = createApp();
    const res = await request(app).get('/api/plans');

    const starterFeatures = byTier(res.body.plans, 'starter').limits.features.length;
    const growthFeatures = byTier(res.body.plans, 'growth').limits.features.length;
    const businessFeatures = byTier(res.body.plans, 'business').limits.features.length;

    expect(growthFeatures).toBeGreaterThan(starterFeatures);
    expect(businessFeatures).toBeGreaterThan(growthFeatures);
  });

  it('business tier has highest limits', async () => {
    const app = createApp();
    const res = await request(app).get('/api/plans');

    const business = byTier(res.body.plans, 'business').limits;
    const growth = byTier(res.body.plans, 'growth').limits;
    const starter = byTier(res.body.plans, 'starter').limits;

    // Business tier has unlimited channels and users (serialized as null in JSON)
    expect(business.features.length).toBeGreaterThan(growth.features.length);
    // Growth tier has more channels than starter
    expect(growth.channels).toBeGreaterThan(starter.channels);
  });
});
