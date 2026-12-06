import { test, expect } from '@playwright/test';

test.describe('Mobile responsive layout', () => {
  test.describe('Bottom tab bar', () => {
    test('bottom tab bar visible on 375px viewport', async ({ page, viewport, browserName }) => {
      test.skip(browserName !== 'chromium', 'Bottom tab bar tests run on Chromium only');
      test.skip(viewport && viewport.width > 767, 'Bottom tab bar only visible on mobile');
      await page.goto('/');
      await page.waitForLoadState('networkidle');

      const tabBar = page.getByRole('navigation').last();
      await expect(tabBar).toBeVisible();
      await expect(tabBar.getByText('Dashboard')).toBeVisible();
      await expect(tabBar.getByText('Inbox')).toBeVisible();
      await expect(tabBar.getByText('Channels')).toBeVisible();
      await expect(tabBar.getByText('Plans')).toBeVisible();
      await expect(tabBar.getByText('Billing')).toBeVisible();
    });

    test('bottom tab bar visible on 414px viewport', async ({ page, viewport, browserName }) => {
      test.skip(browserName !== 'chromium', 'Bottom tab bar tests run on Chromium only');
      test.skip(viewport && viewport.width > 767, 'Bottom tab bar only visible on mobile');
      await page.goto('/');
      await page.waitForLoadState('networkidle');

      const tabBar = page.getByRole('navigation').last();
      await expect(tabBar).toBeVisible();
      await expect(tabBar.getByText('Dashboard')).toBeVisible();
    });

    test('bottom tab bar navigates to channels page', async ({ page, viewport, browserName }) => {
      test.skip(browserName !== 'chromium', 'Bottom tab bar tests run on Chromium only');
      test.skip(viewport && viewport.width > 767, 'Bottom tab bar only visible on mobile');
      await page.goto('/');
      await page.waitForLoadState('networkidle');

      const tabBar = page.getByRole('navigation').last();
      await tabBar.getByText('Channels').click();
      await expect(page).toHaveURL(/channels/, { timeout: 10000 });
    });
  });

  test.describe('Hamburger menu', () => {
    test('hamburger menu opens sidebar overlay on mobile', async ({ page, viewport, browserName }) => {
      test.skip(browserName !== 'chromium', 'Hamburger menu tests run on Chromium only');
      test.skip(viewport && viewport.width > 767, 'Hamburger menu only visible on mobile');
      await page.goto('/');
      await page.waitForLoadState('networkidle');

      const hamburger = page.locator('header button').first();
      await expect(hamburger).toBeVisible();
      await hamburger.click();

      const sidebar = page.locator('aside').first();
      await expect(sidebar).toBeVisible({ timeout: 5000 });
    });
  });

  test.describe('Auth pages', () => {
    test('login page renders on 375px', async ({ page }) => {
      await page.goto('/login');
      await expect(page.getByRole('heading', { name: 'ConvoCX' })).toBeVisible({ timeout: 10000 });
      await expect(page.getByPlaceholder('you@company.com')).toBeVisible();
      await expect(page.getByPlaceholder('Enter your password')).toBeVisible();
    });

    test('register page renders on 414px', async ({ page }) => {
      await page.goto('/register');
      await expect(page.getByRole('heading', { name: 'ConvoCX' })).toBeVisible({ timeout: 10000 });
      await expect(page.getByRole('button', { name: 'Create Account' })).toBeVisible();
      await expect(page.getByPlaceholder('My Company')).toBeVisible();
    });

    test('checkout page renders on 375px', async ({ page }) => {
      await page.goto('/checkout?plan=starter&interval=month');
      await expect(page.getByText('Subscribe to Starter')).toBeVisible({ timeout: 10000 });
    });
  });

  test.describe('Public pages', () => {
    test('terms page renders on 375px', async ({ page }) => {
      await page.goto('/terms');
      await expect(page.getByRole('heading', { name: 'Terms of Service' })).toBeVisible({ timeout: 10000 });
    });

    test('privacy page renders on 414px', async ({ page }) => {
      await page.goto('/privacy');
      await expect(page.getByRole('heading', { name: 'Privacy Policy' })).toBeVisible({ timeout: 10000 });
    });

    test('docs page renders on 375px', async ({ page }) => {
      await page.goto('/docs');
      await expect(page).toHaveURL(/docs/, { timeout: 10000 });
    });

    test('pricing page renders on 375px', async ({ page }) => {
      await page.goto('/pricing');
      await expect(page.getByText('Starter').first()).toBeVisible({ timeout: 10000 });
    });
  });

  test.describe('Scroll prevention', () => {
    test('landing page does not overflow horizontally on 375px', async ({ page }) => {
      await page.goto('/');
      await page.waitForLoadState('networkidle');

      const bodyWidth = await page.evaluate(() => document.body.scrollWidth);
      const viewportWidth = await page.evaluate(() => window.innerWidth);
      expect(bodyWidth).toBeLessThanOrEqual(viewportWidth + 1);
    });

    test('terms page does not overflow horizontally on 414px', async ({ page }) => {
      await page.goto('/terms');
      await page.waitForLoadState('networkidle');

      const bodyWidth = await page.evaluate(() => document.body.scrollWidth);
      const viewportWidth = await page.evaluate(() => window.innerWidth);
      expect(bodyWidth).toBeLessThanOrEqual(viewportWidth + 1);
    });
  });
});
