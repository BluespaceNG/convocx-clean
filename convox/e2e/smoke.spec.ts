import { test, expect } from '@playwright/test';

const API_BASE = process.env.API_BASE || 'http://localhost:3001';

test.describe('ConvoCX smoke tests', () => {
  test.describe('Landing page', () => {
    test('landing page renders hero text', async ({ page }) => {
      await page.goto('/');
      await expect(page.locator('h1').first()).toBeVisible();
      await expect(page.getByText(/conversation/i).first()).toBeVisible();
    });

    test('landing page shows channel icons', async ({ page }) => {
      await page.goto('/');
      await expect(page.getByText('WhatsApp')).toBeVisible({ timeout: 5000 });
      await expect(page.getByText('Telegram')).toBeVisible();
      await expect(page.getByText('Email')).toBeVisible();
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
      expect(body.plans).toBeDefined();
      expect(body.plans.starter).toBeDefined();
      expect(body.plans.growth).toBeDefined();
      expect(body.plans.business).toBeDefined();
    });

    test('health endpoint returns services status', async ({ request }) => {
      const response = await request.get(`${API_BASE}/api/health`);
      expect(response.ok()).toBeTruthy();
      const body = await response.json();
      expect(body.status).toBeDefined();
      expect(body.services).toBeDefined();
    });
  });
});
