import { describe, it, expect } from 'vitest';
import { plansRouter } from './plans';
import express, { Express } from 'express';
import request from 'supertest';

function createApp(): Express {
  const app = express();
  app.use('/api/plans', plansRouter);
  return app;
}

describe('GET /api/plans', () => {
  it('returns all three plans with correct tiers', async () => {
    const app = createApp();
    const res = await request(app).get('/api/plans');

    expect(res.status).toBe(200);
    expect(res.body.plans).toBeDefined();
    expect(res.body.plans.starter).toBeDefined();
    expect(res.body.plans.growth).toBeDefined();
    expect(res.body.plans.business).toBeDefined();
  });

  it('starter plan is free', async () => {
    const app = createApp();
    const res = await request(app).get('/api/plans');

    expect(res.body.plans.starter.monthly).toBe(0);
    expect(res.body.plans.starter.annual).toBe(0);
  });

  it('paid plans have positive pricing and NGN currency', async () => {
    const app = createApp();
    const res = await request(app).get('/api/plans');

    expect(res.body.plans.growth.monthly).toBeGreaterThan(0);
    expect(res.body.plans.growth.annual).toBeGreaterThan(0);
    expect(res.body.plans.growth.currency).toBe('NGN');

    expect(res.body.plans.business.monthly).toBeGreaterThan(0);
    expect(res.body.plans.business.annual).toBeGreaterThan(0);
    expect(res.body.plans.business.currency).toBe('NGN');
  });

  it('annual price is greater than monthly for paid plans', async () => {
    const app = createApp();
    const res = await request(app).get('/api/plans');

    expect(res.body.plans.growth.annual).toBeGreaterThan(res.body.plans.growth.monthly);
    expect(res.body.plans.business.annual).toBeGreaterThan(res.body.plans.business.monthly);
  });

  it('each plan includes limits', async () => {
    const app = createApp();
    const res = await request(app).get('/api/plans');

    for (const tier of ['starter', 'growth', 'business']) {
      expect(res.body.plans[tier].limits).toBeDefined();
      expect(res.body.plans[tier].limits.channels).toBeDefined();
      expect(res.body.plans[tier].limits.users).toBeDefined();
      expect(res.body.plans[tier].limits.features).toBeInstanceOf(Array);
    }
  });

  it('plan tiers have ascending feature sets', async () => {
    const app = createApp();
    const res = await request(app).get('/api/plans');

    const starterFeatures = res.body.plans.starter.limits.features.length;
    const growthFeatures = res.body.plans.growth.limits.features.length;
    const businessFeatures = res.body.plans.business.limits.features.length;

    expect(growthFeatures).toBeGreaterThan(starterFeatures);
    expect(businessFeatures).toBeGreaterThan(growthFeatures);
  });

  it('business tier has highest limits', async () => {
    const app = createApp();
    const res = await request(app).get('/api/plans');

    const business = res.body.plans.business.limits;
    const growth = res.body.plans.growth.limits;
    const starter = res.body.plans.starter.limits;

    // Business tier has unlimited channels and users (serialized as null in JSON)
    expect(business.features.length).toBeGreaterThan(growth.features.length);
    // Growth tier has more channels than starter
    expect(growth.channels).toBeGreaterThan(starter.channels);
  });
});
