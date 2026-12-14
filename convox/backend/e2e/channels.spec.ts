import { test, expect } from '@playwright/test';

const API_BASE = process.env.API_BASE || 'http://localhost:3001';
const uniq = () => `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;

async function login(page: import('@playwright/test').Page, request: import('@playwright/test').APIRequestContext) {
  const email = `e2e-ch-${uniq()}@example.com`;
  const password = 'E2ePassword123!';
  const reg = await request.post(`${API_BASE}/api/auth/register`, {
    data: { accountName: 'E2E Channels WS', email, password },
  });
  expect(reg.ok()).toBeTruthy();
  await page.goto('/');
  await page.getByLabel(/Email address/i).fill(email);
  await page.getByLabel(/^Password/i).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByTestId('shell-new-conversation')).toBeVisible({ timeout: 15000 });
}

test.describe('Channels (astryx)', () => {
  test('channels page loads and Add account opens the tile grid', async ({ page, request }) => {
    await login(page, request);
    await page.evaluate(() => { location.hash = '#/channels'; });
    await expect(page.getByRole('heading', { name: 'Social Accounts' })).toBeVisible({ timeout: 15000 });
    await page.getByTestId('channels-connect').click();
    await page.waitForTimeout(1000);
    await expect(page.locator('button').filter({ hasText: 'WhatsApp' }).first()).toBeVisible({ timeout: 10000 });
    await page.keyboard.press('Escape');
  });

  test('platforms list API returns the catalogue', async ({ request }) => {
    const email = `e2e-plat-${uniq()}@example.com`;
    const reg = await request.post(`${API_BASE}/api/auth/register`, {
      data: { accountName: 'E2E Plat WS', email, password: 'E2ePassword123!' },
    });
    const { token } = await reg.json();
    const res = await request.get(`${API_BASE}/api/channels/platforms/list`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(res.ok()).toBeTruthy();
    const body = await res.json();
    expect(body.platforms.some((p: { id: string }) => p.id === 'whatsapp')).toBeTruthy();
  });
});
