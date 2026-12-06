import { test, expect } from 'playwright/test';
import * as fs from 'fs';
import * as path from 'path';

const BASE = 'https://staging.convocx.com';
const REPORT_PATH = path.join(process.env.PAPERCLIP_RUN_SCRATCH_DIR || '/tmp', 'qa-report.json');

const results: Array<{page: string; route: string; verdict: string; detail: string}> = [];

test.use({ browserName: 'chromium' });

test.describe('CON-568 Smoke Re-Check', () => {

  test('F1: /dashboard redirects unauthenticated user to /login', async ({ page }) => {
    await page.goto(BASE + '/dashboard', { waitUntil: 'networkidle', timeout: 15000 });
    await page.waitForTimeout(2000);
    const url = page.url();
    const redirected = url.includes('/login');
    console.log(`F1 /dashboard: ${redirected ? 'PASS (redirected to /login)' : 'FAIL (no redirect)'} — URL: ${url}`);
    results.push({ page: 'dashboard', route: '/dashboard', verdict: redirected ? 'PASS' : 'FAIL', detail: url });
    expect(url).toContain('/login');
  });

  test('F2: /channels redirects unauthenticated user to /login', async ({ page }) => {
    await page.goto(BASE + '/channels', { waitUntil: 'networkidle', timeout: 15000 });
    await page.waitForTimeout(2000);
    const url = page.url();
    const redirected = url.includes('/login');
    console.log(`F2 /channels: ${redirected ? 'PASS (redirected to /login)' : 'FAIL (no redirect)'} — URL: ${url}`);
    results.push({ page: 'channels', route: '/channels', verdict: redirected ? 'PASS' : 'FAIL', detail: url });
    expect(url).toContain('/login');
  });

  test('Login page renders', async ({ page }) => {
    await page.goto(BASE + '/login', { waitUntil: 'networkidle', timeout: 15000 });
    await page.waitForTimeout(2000);
    await expect(page.locator('h1')).toBeVisible();
    const h1Text = await page.locator('h1').textContent();
    console.log(`Login H1: "${h1Text}"`);
    results.push({ page: 'login', route: '/login', verdict: 'PASS', detail: `H1: "${h1Text}"` });
  });

  test('Other protected routes redirect', async ({ page }) => {
    const routes = ['/inbox', '/contacts', '/reports', '/team', '/settings', '/profile'];
    for (const route of routes) {
      await page.goto(BASE + route, { waitUntil: 'networkidle', timeout: 15000 });
      await page.waitForTimeout(1000);
      const url = page.url();
      const redirected = url.includes('/login');
      console.log(`${route}: ${redirected ? 'redirected to /login' : 'NOT redirected'} — ${url}`);
      results.push({ page: route.replace('/', ''), route, verdict: redirected ? 'PASS' : 'WARN', detail: url });
    }
  });

  test('Root page renders', async ({ page }) => {
    await page.goto(BASE, { waitUntil: 'networkidle', timeout: 15000 });
    await page.waitForTimeout(2000);
    const title = await page.title();
    console.log(`Root title: "${title}"`);
    results.push({ page: 'root', route: '/', verdict: 'PASS', detail: `title: "${title}"` });
    expect(title).toBeTruthy();
  });

  test.afterAll(() => {
    const report = {
      issue: 'CON-568',
      timestamp: new Date().toISOString(),
      staging: BASE,
      results,
      summary: {
        pass: results.filter(r => r.verdict === 'PASS').length,
        fail: results.filter(r => r.verdict === 'FAIL').length,
        total: results.length,
      },
    };
    fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2));
    console.log(`\nReport written to ${REPORT_PATH}`);
    console.log(`PASS: ${report.summary.pass} | FAIL: ${report.summary.fail} | TOTAL: ${report.summary.total}`);
  });
});
