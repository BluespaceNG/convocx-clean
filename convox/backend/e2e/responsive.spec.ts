import { test, expect } from '@playwright/test';

test.describe('Responsive layout (astryx)', () => {
  test('login gate is usable on a narrow viewport', async ({ page, viewport, browserName }) => {
    test.skip(browserName !== 'chromium', 'Responsive tests run on Chromium only');
    test.skip(!!viewport && viewport.width > 767, 'Narrow-viewport assertions only');
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible({ timeout: 10000 });
    const box = await page.getByLabel(/Email address/i).boundingBox();
    expect(box).not.toBeNull();
    expect(box!.width).toBeLessThan(480);
  });
});
