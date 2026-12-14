import { test, expect } from '@playwright/test';

const API_BASE = process.env.API_BASE || 'http://localhost:3001';
const uniq = () => `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;

test.describe('Inbox (astryx)', () => {
  test('widget message appears in the queue and can be replied to', async ({ page, request }) => {
    const email = `e2e-inbox-${uniq()}@example.com`;
    const password = 'E2ePassword123!';
    const reg = await request.post(`${API_BASE}/api/auth/register`, {
      data: { accountName: 'E2E Inbox WS', email, password },
    });
    expect(reg.ok()).toBeTruthy();
    const { token } = await reg.json();
    const headers = { Authorization: `Bearer ${token}` };

    const ch = await request.post(`${API_BASE}/api/channels`, {
      headers,
      data: { platform: 'website', name: 'E2E Web', credentials: {} },
    });
    expect(ch.ok()).toBeTruthy();
    const channel = (await ch.json()).channel;
    const siteKey = channel.platformMetadata.widgetKey as string;
    expect(siteKey).toBeTruthy();

    const wm = await request.post(`${API_BASE}/api/widget/messages`, {
      data: { siteKey, visitor: { name: 'E2E Visitor', email: 'visitor@e2e.test' }, body: 'Hello from the e2e widget' },
    });
    expect(wm.ok()).toBeTruthy();

    await page.goto('/');
    await page.getByLabel(/Email address/i).fill(email);
    await page.getByLabel(/^Password/i).fill(password);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page.getByTestId('shell-new-conversation')).toBeVisible({ timeout: 15000 });

    const row = page.getByTestId('inbox-queue-row').filter({ hasText: 'E2E Visitor' }).first();
    await expect(row).toBeVisible({ timeout: 15000 });
    await row.click();
    await expect(page.getByTestId('inbox-thread-messages')).toContainText('Hello from the e2e widget', { timeout: 10000 });

    await page.getByTestId('composer-input').fill('Reply from e2e agent');
    await page.getByTestId('composer-send').click();
    await expect(page.getByTestId('inbox-thread-messages')).toContainText('Reply from e2e agent', { timeout: 10000 });
  });

  test('inbox search filters the queue', async ({ page, request }) => {
    const email = `e2e-search-${uniq()}@example.com`;
    const password = 'E2ePassword123!';
    const reg = await request.post(`${API_BASE}/api/auth/register`, {
      data: { accountName: 'E2E Search WS', email, password },
    });
    expect(reg.ok()).toBeTruthy();
    await page.goto('/');
    await page.getByLabel(/Email address/i).fill(email);
    await page.getByLabel(/^Password/i).fill(password);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page.getByTestId('shell-new-conversation')).toBeVisible({ timeout: 15000 });
    const search = page.locator('[data-testid="inbox-queue"] input[type="text"]').first();
    await expect(search).toBeVisible({ timeout: 10000 });
    await search.fill('nothing-matches-this');
    await page.waitForTimeout(800);
    await expect(page.getByTestId('inbox-queue-row')).toHaveCount(0);
  });
});
