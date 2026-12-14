import { test, expect } from '@playwright/test';

const API_BASE = process.env.API_BASE || 'http://localhost:3001';

test.describe('ConvoCX smoke tests (astryx shell)', () => {
  test('root shows the login gate for unauthenticated users', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible({ timeout: 10000 });
    await expect(page.getByLabel(/Email address/i)).toBeVisible();
  });

  test('health endpoint returns alive', async ({ request }) => {
    const response = await request.get(`${API_BASE}/api/health/live`);
    expect(response.ok()).toBeTruthy();
    const body = await response.json();
    expect(body.status).toBe('alive');
  });

  test('ready endpoint returns ready', async ({ request }) => {
    const response = await request.get(`${API_BASE}/api/health/ready`);
    expect(response.ok()).toBeTruthy();
  });
});
