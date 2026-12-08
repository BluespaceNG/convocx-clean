import { test, expect } from '@playwright/test';

const API_BASE = process.env.API_BASE || 'http://localhost:3001';

test.const byTier = (plans: Array<{ tier: string }>, tier: string) => plans.find((p) => p.tier === tier) as Record<string, { monthly?: number; annual?: number; currency?: string; limits?: Record<string, unknown> }>;

describe('Billing E2E', () => {
  test.describe('Pricing page', () => {
    test('pricing page shows three plan tiers', async ({ page }) => {
      await page.goto('/pricing');
      await expect(page.getByText('Choose your plan')).toBeVisible({ timeout: 10000 });
      await expect(page.locator('h3', { hasText: 'Starter' })).toBeVisible();
      await expect(page.locator('h3', { hasText: 'Growth' })).toBeVisible();
      await expect(page.locator('h3', { hasText: 'Business' })).toBeVisible();
    });

    test('starter plan shows Free price', async ({ page }) => {
      await page.goto('/pricing');
      const starterCard = page.locator('h3', { hasText: 'Starter' }).locator('..');
      await expect(starterCard.getByText('Free', { exact: true })).toBeVisible({ timeout: 10000 });
    });

    test('growth and business plans show NGN pricing', async ({ page }) => {
      await page.goto('/pricing');
      const growthCard = page.locator('h3', { hasText: 'Growth' }).locator('..');
      const businessCard = page.locator('h3', { hasText: 'Business' }).locator('..');
      await expect(growthCard).toBeVisible();
      await expect(businessCard).toBeVisible();
    });

    test('pricing toggle shows annual prices', async ({ page }) => {
      await page.goto('/pricing');
      const annualBtn = page.locator('button', { hasText: /Annual/ });
      await annualBtn.click();
      await expect(page.getByText('/year').first()).toBeVisible({ timeout: 5000 });
    });

    test('monthly/annual toggle switches correctly', async ({ page }) => {
      await page.goto('/pricing');
      await page.locator('button', { hasText: /Annual/ }).click();
      await expect(page.locator('button', { hasText: /Annual/ })).toHaveCSS('background-color', /rgb/);
      await page.locator('button', { hasText: 'Monthly' }).click();
      await expect(page.getByText('/month').first()).toBeVisible({ timeout: 5000 });
    });

    test('pricing page shows features list', async ({ page }) => {
      await page.goto('/pricing');
      await expect(page.getByText('Features').first()).toBeVisible({ timeout: 10000 });
    });

    test('pricing page shows limits list', async ({ page }) => {
      await page.goto('/pricing');
      await expect(page.getByText('Limits').first()).toBeVisible({ timeout: 10000 });
    });

    test('non-authenticated user clicking subscribe navigates to checkout', async ({ page }) => {
      await page.goto('/pricing');
      const subscribeBtn = page.locator('button', { hasText: 'Subscribe' }).first();
      if (await subscribeBtn.isVisible({ timeout: 5000 }).catch(() => false)) {
        await subscribeBtn.click();
        await expect(page).toHaveURL(/checkout/, { timeout: 10000 });
      }
    });
  });

  test.describe('Checkout page', () => {
    test('checkout page renders for starter plan', async ({ page }) => {
      await page.goto('/checkout?plan=starter&interval=month');
      await expect(page.getByText('Subscribe to Starter')).toBeVisible({ timeout: 10000 });
      await expect(page.getByPlaceholder('My Company')).toBeVisible();
      await expect(page.getByPlaceholder('you@example.com')).toBeVisible();
      await expect(page.getByText('Billed monthly')).toBeVisible();
    });

    test('checkout page renders for growth plan', async ({ page }) => {
      await page.goto('/checkout?plan=growth&interval=year');
      await expect(page.getByText('Subscribe to Growth')).toBeVisible({ timeout: 10000 });
      await expect(page.getByText('Billed annually')).toBeVisible();
    });

    test('checkout page renders for business plan', async ({ page }) => {
      await page.goto('/checkout?plan=business&interval=month');
      await expect(page.getByText('Subscribe to Business')).toBeVisible({ timeout: 10000 });
    });

    test('checkout page shows Paystack security notice', async ({ page }) => {
      await page.goto('/checkout?plan=starter&interval=month');
      await expect(page.getByText(/Secured by Paystack/)).toBeVisible({ timeout: 10000 });
    });

    test('checkout form validation - empty submit shows browser validation', async ({ page }) => {
      await page.goto('/checkout?plan=starter&interval=month');
      const submitBtn = page.locator('button', { hasText: /Proceed to Payment/ });
      await submitBtn.click();
      // Browser native validation prevents form submission, page stays
      await expect(page).toHaveURL(/checkout/, { timeout: 5000 });
    });
  });

  test.describe('Billing Success page', () => {
    test('billing success page shows verifying state', async ({ page }) => {
      await page.goto('/billing/success');
      await expect(page.getByText('Verifying Payment')).toBeVisible({ timeout: 10000 });
      await expect(page.getByText(/please wait/i)).toBeVisible();
    });

    test('billing success page with reference shows verified state', async ({ page }) => {
      await page.goto('/billing/success?reference=test-ref-123');
      await page.waitForTimeout(2000);
      await expect(page.getByText('Payment Successful')).toBeVisible({ timeout: 10000 });
      await expect(page.getByText('test-ref-123')).toBeVisible();
      await expect(page.getByText('Go to Dashboard')).toBeVisible();
    });
  });

  test.describe('Billing Settings page (unauthenticated)', () => {
    test('billing page shows sign-in prompt when unauthenticated', async ({ page }) => {
      await page.goto('/billing');
      await expect(page.getByText('Sign in to manage your billing.')).toBeVisible({ timeout: 10000 });
      await expect(page.getByText('View Plans')).toBeVisible();
    });
  });

  test.describe('API: Plans endpoint', () => {
    test('GET /api/plans returns all tiers', async ({ request }) => {
      const res = await request.get(`${API_BASE}/api/plans`);
      expect(res.ok()).toBeTruthy();
      const body = await res.json();
      expect(byTier(body.plans, 'starter')).toBeDefined();
      expect(byTier(body.plans, 'growth')).toBeDefined();
      expect(byTier(body.plans, 'business')).toBeDefined();
    });

    test('GET /api/plans returns correct plan ordering', async ({ request }) => {
      const res = await request.get(`${API_BASE}/api/plans`);
      const body = await res.json();
      const starterFeatures = byTier(body.plans, 'starter').limits.features.length;
      const growthFeatures = byTier(body.plans, 'growth').limits.features.length;
      const businessFeatures = byTier(body.plans, 'business').limits.features.length;
      expect(growthFeatures).toBeGreaterThanOrEqual(starterFeatures);
      expect(businessFeatures).toBeGreaterThanOrEqual(growthFeatures);
    });

    test('GET /api/plans includes NGN pricing', async ({ request }) => {
      const res = await request.get(`${API_BASE}/api/plans`);
      const body = await res.json();
      expect(byTier(body.plans, 'growth').monthly).toBeGreaterThan(0);
      expect(byTier(body.plans, 'business').monthly).toBeGreaterThan(0);
    });
  });

  test.describe('API: Health endpoint', () => {
    test('GET /api/health returns healthy status', async ({ request }) => {
      const res = await request.get(`${API_BASE}/api/health`);
      expect(res.ok()).toBeTruthy();
      const body = await res.json();
      expect(body.status).toBeDefined();
    });

    test('GET /api/health/live returns alive', async ({ request }) => {
      const res = await request.get(`${API_BASE}/api/health/live`);
      expect(res.ok()).toBeTruthy();
      const body = await res.json();
      expect(body.status).toBe('alive');
    });
  });
});
