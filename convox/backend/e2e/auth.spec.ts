import { test, expect } from '@playwright/test';

const uniq = () => `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;

async function loginUi(page: import('@playwright/test').Page, email: string, password: string) {
  await page.goto('/');
  await page.getByLabel(/Email address/i).fill(email);
  await page.getByLabel(/^Password/i).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByTestId('shell-new-conversation')).toBeVisible({ timeout: 15000 });
}

test.describe('Auth (astryx login gate)', () => {
  test('register creates an account and lands in the inbox shell', async ({ page }) => {
    const email = `e2e-${uniq()}@example.com`;
    await page.goto('/');
    await page.getByRole('button', { name: 'Create an account' }).click();
    await page.getByLabel(/Workspace \/ company name/i).fill('E2E WS');
    await page.getByLabel(/Email address/i).fill(email);
    await page.getByLabel(/Password/i).fill('E2ePassword123!');
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(page.getByTestId('shell-new-conversation')).toBeVisible({ timeout: 15000 });
  });

  test('login with wrong password shows an error', async ({ page }) => {
    await page.goto('/');
    await page.getByLabel(/Email address/i).fill('nobody@example.com');
    await page.getByLabel(/^Password/i).fill('WrongPassword123!');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page.getByRole('alert')).toBeVisible({ timeout: 10000 });
  });

  test('login with a registered user lands in the shell', async ({ page, request }) => {
    const API_BASE = process.env.API_BASE || 'http://localhost:3001';
    const email = `e2e-login-${uniq()}@example.com`;
    const reg = await request.post(`${API_BASE}/api/auth/register`, {
      data: { accountName: 'E2E Login WS', email, password: 'E2ePassword123!' },
    });
    expect(reg.ok()).toBeTruthy();
    await loginUi(page, email, 'E2ePassword123!');
  });

  test('forgot-password page is reachable from the login gate', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Forgot password?' }).click();
    await expect(page.getByTestId('forgot-email')).toBeVisible({ timeout: 10000 });
  });
});
