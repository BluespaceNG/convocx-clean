import { test, expect } from '@playwright/test';

const API_BASE = process.env.API_BASE || 'http://localhost:3001';

test.describe('Billing (astryx)', () => {
  test('plans endpoint returns the tier catalogue', async ({ request }) => {
    const res = await request.get(`${API_BASE}/api/plans`);
    expect(res.ok()).toBeTruthy();
    const body = await res.json();
    expect(body.plans.some((p: { tier: string }) => p.tier === 'starter')).toBeTruthy();
  });

  test('checkout without a session is rejected', async ({ request }) => {
    const res = await request.post(`${API_BASE}/api/billing/checkout`, {
      data: { plan: 'growth', cycle: 'monthly' },
    });
    expect(res.status()).toBe(401);
  });
});
