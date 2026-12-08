import { test, expect } from '@playwright/test';

const API_BASE = process.env.API_BASE || 'http://localhost:3001';

test.describe('ConvoCX smoke tests', () => {
  test.describe('App root', () => {
    // Marketing landing is served by WordPress; the app root must land on Login.
    test('root redirects unauthenticated users to login', async ({ page }) => {
      await page.goto('/');
      await expect(page).toHaveURL(/\/login/, { timeout: 10000 });
      await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
    });

    test('login page shows brand and tagline', async ({ page }) => {
      await page.goto('/login');
      await expect(page.locator('h1').first()).toBeVisible();
      await expect(page.getByText(/every conversation, one inbox/i).first()).toBeVisible();
    });
  });

  test.describe('Public pages', () => {
    test('docs page loads', async ({ page }) => {
      await page.goto('/docs');
      await expect(page).toHaveURL(/docs/);
    });

    test('terms page loads', async ({ page }) => {
      await page.goto('/terms');
      await expect(page).toHaveURL(/terms/);
    });

    test('privacy page loads', async ({ page }) => {
      await page.goto('/privacy');
      await expect(page).toHaveURL(/privacy/);
    });
  });

  test.describe('API health', () => {
    test('health endpoint returns alive', async ({ request }) => {
      const response = await request.get(`${API_BASE}/api/health/live`);
      expect(response.ok()).toBeTruthy();
      const body = await response.json();
      expect(body.status).toBe('alive');
    });

    test('plans endpoint returns all tiers', async ({ request }) => {
      const response = await request.get(`${API_BASE}/api/plans`);
      expect(response.ok()).toBeTruthy();
      const body = await response.json();
      expect(Array.isArray(body.plans)).toBe(true);
      const tiers = body.plans.map((p: { tier: string }) => p.tier);
      expect(tiers).toEqual(expect.arrayContaining(['starter', 'growth', 'business']));
    });

    test('health endpoint returns services status', async ({ request }) => {
      const response = await request.get(`${API_BASE}/api/health`);
      expect(response.ok()).toBeTruthy();
      const body = await response.json();
      expect(body.status).toBeDefined();
      expect(body.checks).toBeDefined();
    });
  });
});
