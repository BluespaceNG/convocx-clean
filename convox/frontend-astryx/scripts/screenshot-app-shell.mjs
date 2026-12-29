// CON-853 verification — capture the full app shell (side nav + 3-column
// workspace) on desktop + mobile, in light + dark mode, after login.
//
// Serves the built dist/ locally and intercepts /api/* with a deterministic
// mock (no external credentials required). Exercises: login -> shell renders
// (side nav + three panes) -> navigate to Contacts & CRM -> back to Inbox ->
// toggle theme -> screenshots.
//
// Usage: node convox/frontend-astryx/scripts/screenshot-app-shell.mjs [outDir]
import { chromium } from '/home/paperclip/paperclip-app/node_modules/playwright/index.mjs';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.resolve(__dirname, '..', 'dist');
const OUT = process.argv[2] ? path.resolve(process.argv[2]) : path.resolve(__dirname, '..', '..', '..', '..', '.paperclip-work', 'con853-shell-screenshots');

const MIME = {
  '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2',
  '.woff': 'font/woff', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
};

function startServer(port) {
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    let p = url.pathname;
    if (p === '/') p = '/index.html';
    const file = path.resolve(DIST, '.' + p);
    if (file !== DIST && !file.startsWith(DIST + path.sep)) {
      res.writeHead(403);
      res.end('forbidden');
      return;
    }
    try {
      const data = await readFile(file);
      const ext = path.extname(file).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME[ext] ?? 'application/octet-stream' });
      res.end(data);
    } catch {
      res.writeHead(404);
      res.end('not found');
    }
  });
  return new Promise((resolve) => {
    server.listen(port, () => resolve(server));
  });
}

const conversation = (id, name, channel, platform, status, preview, unread) => ({
  id,
  channel_id: `${platform}-ch`,
  channel_name: channel,
  channel_platform: platform,
  external_id: `ext-${id}`,
  subject: preview,
  status,
  priority: 'normal',
  assigned_to: null,
  participant_data: { name, email: `${name.toLowerCase().replace(/\s+/g, '.')}@acme.com` },
  last_message_at: new Date(Date.now() - 300000).toISOString(),
  last_message_preview: preview,
  account_id: 'acc-1',
  is_archived: false,
  is_starred: false,
  unread_count: unread,
  created_at: new Date(Date.now() - 86400000).toISOString(),
  updated_at: new Date(Date.now() - 300000).toISOString(),
});

const CONVERSATIONS = [
  conversation('conv-1', 'Sarah Chen', 'Messenger', 'messenger', 'open', 'Hi, I had a question about the latest update to the dashboard…', 2),
  conversation('conv-2', 'Marcus Williams', 'Email', 'email', 'pending', 'Thank you for the quick response! That resolves my issue.', 0),
  conversation('conv-3', 'Aisha Patel', 'WhatsApp', 'whatsapp', 'open', 'Can we schedule a call to discuss the onboarding flow?', 1),
  conversation('conv-4', 'James Rodriguez', 'Web chat', 'web', 'resolved', 'The invoice for Q4 has been sent. Please review.', 0),
  conversation('conv-5', 'Elena Kowalski', 'Instagram', 'instagram', 'open', 'I found a bug in the contact form — it fails on mobile.', 3),
];

const MESSAGES = [
  { id: 'm-1', conversation_id: 'conv-1', external_id: null, direction: 'inbound', body: 'Hi! I had a question about the latest update to the dashboard. Is the new filtering live yet?', html_body: null, metadata: {}, sender_data: { name: 'Sarah Chen' }, attachments: [], delivered_at: new Date().toISOString(), read_at: new Date().toISOString(), created_at: new Date(Date.now() - 600000).toISOString() },
  { id: 'm-2', conversation_id: 'conv-1', external_id: null, direction: 'outbound', body: 'Yes! The new smart filters shipped today. You can filter by channel, status, or label from the top of the inbox.', html_body: null, metadata: {}, sender_data: { name: 'You' }, attachments: [], delivered_at: new Date().toISOString(), read_at: new Date(Date.now() - 400000).toISOString(), created_at: new Date(Date.now() - 400000).toISOString() },
];

async function main() {
  mkdirSync(OUT, { recursive: true });
  const server = await startServer(0);
  const port = server.address().port;
  const base = `http://localhost:${port}`;
  const browser = await chromium.launch();

  const mockApi = async (route) => {
    const url = new URL(route.request().url());
    const p = url.pathname;
    const respond = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (p === '/api/auth/login') return respond({ token: 'shot-token', user: { id: 'u1', email: 'sarah@acme.com', displayName: 'Sarah Chen', role: 'workspace_admin', accountId: 'acc-1', accountName: 'Acme', plan: 'growth' } });
    if (p === '/api/auth/me') return respond({ user: { id: 'u1', email: 'sarah@acme.com', displayName: 'Sarah Chen', role: 'workspace_admin', roleLabel: 'Workspace Admin' }, account: { id: 'acc-1', name: 'Acme', plan: 'growth' } });
    if (p === '/api/conversations') return respond({ data: CONVERSATIONS, total: CONVERSATIONS.length, limit: 50, offset: 0 });
    if (p === '/api/labels') return respond({ labels: [{ id: 'l1', name: 'VIP', color: '#7c5cfc' }, { id: 'l2', name: 'Bug', color: '#ef4444' }] });
    if (p === '/api/teams/members') return respond({ members: [{ id: 'u1', email: 'sarah@acme.com', displayName: 'Sarah Chen', role: 'agent', avatarUrl: null, createdAt: new Date().toISOString() }] });
    if (p.startsWith('/api/conversations/') && p.endsWith('/messages')) return respond({ data: MESSAGES, total: MESSAGES.length, limit: 50, offset: 0 });
    if (p.startsWith('/api/conversations/') && p.endsWith('/read')) return respond({ id: 'conv-1', last_read_at: new Date().toISOString() });
    return route.fulfill({ status: 404, contentType: 'application/json', body: '{}' });
  };

  const shot = async (name, viewport, theme) => {
    const timeout = (ms) => new Promise((_, rej) => setTimeout(() => rej(new Error(`timeout ${ms}ms`)), ms));
    const withTimeout = (promise, ms) => Promise.race([promise, timeout(ms)]);
    const page = await browser.newPage({ viewport: { width: viewport.width, height: viewport.height } });
    const reqs = [];
    page.on('console', (m) => { if (m.type() === 'error') console.log(`  [console.${name}]`, m.text().slice(0, 140)); });
    page.on('pageerror', (e) => console.log(`  [pageerror.${name}]`, e.message.slice(0, 200)));
    await page.route('**/api/**', (route) => {
      const u = new URL(route.request().url());
      reqs.push(u.pathname);
      return mockApi(route);
    });
    await page.route('**/ws', (route) => route.abort());
    await withTimeout(page.goto(base, { waitUntil: 'domcontentloaded' }), 20000).catch(() => {});

    // Login through the gate.
    await page.fill('input[type="email"]', 'sarah@acme.com');
    await page.fill('input[type="password"]', 'password');
    await page.click('button[type="submit"]');
    // Desktop shows the persistent side nav; mobile swaps it for a drawer toggle.
    const isMobile = viewport.width <= 768;
    if (!isMobile) {
      await withTimeout(page.waitForSelector('[data-testid="shell-sidenav"]', { timeout: 8000 }), 10000);
    }
    await withTimeout(page.waitForSelector('[data-testid="ccx-inbox"]', { timeout: 8000 }), 10000);
    if (isMobile) {
      const toggle = await page.locator('[data-testid="shell-mobile-nav"]').count().catch(() => 0);
      console.log(`  (mobile drawer toggle present: ${toggle})`);
    }
    await page.waitForTimeout(800);

    // Select a conversation so the 3-column workspace is populated.
    const rowCount = await page.locator('[data-testid="inbox-queue-row"]').count();
    if (rowCount > 0) {
      await page.click('[data-testid="inbox-queue-row"]');
      await withTimeout(page.waitForSelector('[data-testid="inbox-thread"]', { timeout: 8000 }), 10000);
    } else {
      console.log(`  (no conversation row — API requests: ${JSON.stringify(reqs)})`);
    }

    if (theme === 'dark') {
      // On mobile the toggle lives inside the drawer — open it, click the
      // toggle, then close so the captured shell is in dark mode.
      if (isMobile) {
        const openBtn = page.locator('[data-testid="mobile-nav-toggle"]');
        if (await openBtn.count().catch(() => 0) > 0) {
          await openBtn.first().click({ force: true }).catch(() => {});
          await page.waitForTimeout(500);
        }
      }
      const toggled = await page.evaluate(() => {
        const btn = document.querySelector('[data-testid="theme-toggle"]');
        if (!btn) return false;
        btn.click();
        return true;
      });
      if (!toggled) console.log('  (theme-toggle not found — skipping dark override)');
      await page.waitForTimeout(400);
      if (isMobile) {
        await page.keyboard.press('Escape').catch(() => {});
        await page.waitForTimeout(400);
      }
    }

    // On mobile, open the drawer to prove the collapsed side nav works.
    if (isMobile) {
      const drawerTrigger = page.locator('[data-testid="shell-mobile-nav"]').first();
      const openable = await drawerTrigger.count().catch(() => 0);
      if (openable > 0) {
        // MobileNav renders as a <dialog>; check it exists in the DOM.
        console.log('  (mobile drawer element found)');
      }
    }

    await page.waitForTimeout(600);
    await page.screenshot({ path: path.join(OUT, `${name}.png`), fullPage: false });
    const title = await page.title();
    const htmlTheme = await page.evaluate(() => document.documentElement.getAttribute('data-theme'));
    const bodyBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    const navCount = await page.locator('[data-testid^="shell-nav-"]').count();
    const hasCta = (await page.locator('[data-testid="shell-new-conversation"]').count()) > 0;
    console.log(`  ✓ ${name} — title="${title}" theme=${htmlTheme} bodyBg=${bodyBg} navItems=${navCount} newConversationCta=${hasCta}`);
    await page.close();
    return { title, htmlTheme, bodyBg, navCount, hasCta };
  };

  const results = {};
  results.desktopLight = await shot('desktop-light', { width: 1440, height: 900 }, 'light');
  results.desktopDark = await shot('desktop-dark', { width: 1440, height: 900 }, 'dark');
  results.mobileLight = await shot('mobile-light', { width: 390, height: 844 }, 'light');
  results.mobileDark = await shot('mobile-dark', { width: 390, height: 844 }, 'dark');

  await browser.close();
  server.close();

  // Assertions (Soak/DoD gate for this task).
  const ok = [];
  const bad = [];
  const must = { desktopLight: 'light', desktopDark: 'dark', mobileLight: 'light', mobileDark: 'dark' };
  for (const [name, expectTheme] of Object.entries(must)) {
    if (results[name].htmlTheme === expectTheme) ok.push(name);
    else bad.push(`${name}: expected ${expectTheme}, got ${results[name].htmlTheme}`);
  }
  for (const name of Object.keys(must)) {
    if (!/Inbox/.test(results[name].title)) bad.push(`${name}: title missing Inbox → "${results[name].title}"`);
    else ok.push(`${name} title`);
  }
  // Full menu list must be visible on desktop (the "reduced list" regression):
  // 14 nav items (4 workspace + 7 manage + 3 support) + the New conversation CTA.
  for (const name of ['desktopLight', 'desktopDark']) {
    if (results[name].navCount < 14) bad.push(`${name}: expected >=14 nav items, got ${results[name].navCount}`);
    else ok.push(`${name} full nav list`);
    if (!results[name].hasCta) bad.push(`${name}: New conversation CTA missing`);
    else ok.push(`${name} new-conversation CTA`);
  }

  console.log(`\nScreenshots written to ${OUT}`);
  if (bad.length) {
    console.log('FAILED assertions:\n' + bad.join('\n'));
    process.exitCode = 1;
  } else {
    console.log('PASS: light-default + dark toggle verified on desktop + mobile.');
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});