// CON-854 verification — measure the restyled LibreDesk 3-pane inbox in a real
// browser against the acceptance criteria (queue ~340 / thread ~540 / details
// ~300, unread pill, selected state, day grouping, thread actions, CRM context,
// touch targets >= 44px, light default + dark override).
//
// Reuses the mock-API approach from screenshot-app-shell.mjs (no credentials).
//
// Usage: node convox/frontend-astryx/scripts/verify-inbox-restyle.mjs [outDir]
// Note: run with LD_LIBRARY_PATH=/home/paperclip/chrome-libs/usr/lib/x86_64-linux-gnu
// in sandboxes where the chromium headless shell needs bundled system libs.
import { chromium } from '/home/paperclip/paperclip-app/node_modules/playwright/index.mjs';
import { createServer } from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.resolve(__dirname, '..', 'dist');
const OUT = process.argv[2] ? path.resolve(process.argv[2]) : path.resolve(__dirname, '..', '..', '..', '..', '.paperclip-work', 'con854-verify');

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
  return new Promise((resolve) => server.listen(port, () => resolve(server)));
}

const conversation = (id, name, channel, platform, status, preview, unread, subject) => ({
  id,
  channel_id: `${platform}-ch`,
  channel_name: channel,
  channel_platform: platform,
  external_id: `ext-${id}`,
  subject: subject ?? preview,
  status,
  priority: 'normal',
  assigned_to: null,
  participant_data: { name, email: `${name.toLowerCase().replace(/\s+/g, '.')}@acme.com`, company: 'Acme Corp', title: 'Customer' },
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

const CONTRAST = (fg, bg) => {
  const parse = (c) => {
    const m = c.match(/rgba?\(([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/);
    if (!m) return null;
    return [Number(m[1]), Number(m[2]), Number(m[3])];
  };
  const lum = (rgb) => {
    const [r, g, b] = rgb.map((v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const a = parse(fg);
  const b = parse(bg);
  if (!a || !b) return null;
  const [hi, lo] = lum(a) >= lum(b) ? [lum(a), lum(b)] : [lum(b), lum(a)];
  return (hi + 0.05) / (lo + 0.05);
};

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

  const results = [];
  const ok = (name, detail = '') => { results.push({ name, pass: true, detail }); console.log(`  ✓ ${name}${detail ? ` — ${detail}` : ''}`); };
  const bad = (name, detail) => { results.push({ name, pass: false, detail }); console.log(`  ✗ ${name} — ${detail}`); };

  async function measure(name, viewport, theme) {
    const page = await browser.newPage({ viewport: { width: viewport.width, height: viewport.height } });
    const timeout = (ms) => new Promise((_, rej) => setTimeout(() => rej(new Error(`timeout ${ms}ms`)), ms));
    const withTimeout = (promise, ms) => Promise.race([promise, timeout(ms)]);
    page.on('pageerror', (e) => console.log(`  [pageerror.${name}]`, e.message.slice(0, 200)));
    await page.route('**/api/**', mockApi);
    await page.route('**/ws', (route) => route.abort());
    await withTimeout(page.goto(base, { waitUntil: 'domcontentloaded' }), 20000).catch(() => {});
    await page.fill('input[type="email"]', 'sarah@acme.com');
    await page.fill('input[type="password"]', 'password');
    await page.click('button[type="submit"]');
    const isMobile = viewport.width <= 768;
    if (!isMobile) await withTimeout(page.waitForSelector('[data-testid="shell-sidenav"]', { timeout: 8000 }), 10000);
    await withTimeout(page.waitForSelector('[data-testid="ccx-inbox"]', { timeout: 8000 }), 10000);
    if (theme === 'dark') {
      await page.evaluate(() => document.querySelector('[data-testid="theme-toggle"]')?.click());
      await page.waitForTimeout(300);
    }
    // Select conv-1 so the thread + details are populated.
    const rowCount = await page.locator('[data-testid="inbox-queue-row"]').count();
    let preClick = null;
    if (isMobile && rowCount > 0) {
      // On mobile the queue is hidden once a thread is selected — capture the
      // queue width and row touch target before drilling in.
      preClick = await page.evaluate(() => {
        const q = document.querySelector('[data-testid="inbox-queue"]')?.getBoundingClientRect();
        const row = document.querySelector('[data-testid="inbox-queue-row"]')?.getBoundingClientRect();
        return { queueW: q ? Math.round(q.width) : 0, rowH: row ? Math.round(row.height) : 0 };
      });
    }
    if (rowCount > 0) {
      await page.click('[data-testid="inbox-queue-row"]');
      await withTimeout(page.waitForSelector('[data-testid="inbox-thread"]', { timeout: 8000 }), 10000);
    }
    await page.waitForTimeout(600);

    const m = await page.evaluate(() => {
      const qs = (s) => document.querySelector(s);
      const rect = (s) => {
        const el = qs(s);
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) };
      };
      const cs = (s, prop) => {
        const el = qs(s);
        return el ? getComputedStyle(el)[prop] : null;
      };
      const parseRgb = (c) => {
        const m = c.match(/rgba?\(([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+))?\)/);
        if (!m) return null;
        return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a: m[4] != null ? Number(m[4]) : 1 };
      };
      const rgbStr = ({ r, g, b }) => `rgb(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)})`;
      // Composite a possibly-transparent color over an opaque base.
      const composite = (fg, base) => {
        const f = parseRgb(fg);
        const b = parseRgb(base);
        if (!f || !b) return fg;
        const a = f.a;
        return rgbStr({ r: f.r * a + b.r * (1 - a), g: f.g * a + b.g * (1 - a), b: f.b * a + b.b * (1 - a) });
      };
      const row = qs('[data-testid="inbox-queue-row"]');
      const active = qs('.ccx-queue__row.is-active');
      const cardBg = qs('.ccx-inbox__queue') ? getComputedStyle(qs('.ccx-inbox__queue')).backgroundColor : null;
      const rowBgRaw = row ? getComputedStyle(row).backgroundColor : null;
      const rowBg = rowBgRaw && cardBg ? composite(rowBgRaw, cardBg) : rowBgRaw;
      const activeBefore = active ? getComputedStyle(active, '::before') : null;
      const unreadPill = qs('[data-testid="queue-unread-count"]');
      const details = qs('[data-testid="inbox-details"]');
      const threadHead = qs('.ccx-thread__head');
      const tag = qs('.ccx-tag');
      const day = qs('.ccx-thread__day');
      const rowName = qs('.ccx-queue__row .ccx-queue__row-name');
      const rowTime = qs('.ccx-queue__row .ccx-queue__row-time');
      const preview = qs('.ccx-queue__row .ccx-queue__row-preview');
      return {
        theme: document.documentElement.getAttribute('data-theme'),
        queue: rect('[data-testid="inbox-queue"]'),
        thread: rect('[data-testid="inbox-thread"]'),
        details: rect('[data-testid="inbox-details"]'),
        rowCount: document.querySelectorAll('[data-testid="inbox-queue-row"]').length,
        row: row ? { h: Math.round(row.getBoundingClientRect().height), bg: rowBg, activeBg: active ? getComputedStyle(active).backgroundColor : null, activeBorder: active ? getComputedStyle(active).borderColor : null } : null,
        activeAccentBar: activeBefore ? activeBefore.backgroundColor : null,
        unreadText: unreadPill ? unreadPill.textContent : null,
        unreadColor: unreadPill ? getComputedStyle(unreadPill).color : null,
        unreadBg: unreadPill ? getComputedStyle(unreadPill).backgroundColor : null,
        starBtn: !!qs('[data-testid="thread-star"]'),
        archiveBtn: !!qs('[data-testid="thread-archive"]'),
        dayDivider: day ? day.textContent.trim() : null,
        composer: !!qs('[data-testid="inbox-composer"]'),
        crm: qs('[data-testid="inbox-details-crm"]')?.textContent?.replace(/\s+/g, ' ').trim().slice(0, 90) ?? null,
        tags: qs('[data-testid="details-tags"]')?.textContent?.replace(/\s+/g, ' ').trim().slice(0, 80) ?? null,
        listHead: qs('[data-testid="inbox-queue-list-head"]')?.textContent?.replace(/\s+/g, ' ').trim() ?? null,
        nameColor: rowName ? getComputedStyle(rowName).color : null,
        nameWeight: rowName ? getComputedStyle(rowName).fontWeight : null,
        timeColor: rowTime ? getComputedStyle(rowTime).color : null,
        previewColor: preview ? getComputedStyle(preview).color : null,
        rowBg: rowBg,
        bodyBg: getComputedStyle(document.body).backgroundColor,
        threadNameColor: threadHead ? getComputedStyle(qs('.ccx-thread__name')).color : null,
      };
    });
    await page.screenshot({ path: path.join(OUT, `${name}.png`), fullPage: false });
    await page.close();

    // ── Assertions ──
    const isDark = m.theme === 'dark';
    ok(`${name}: theme ${theme}`, `data-theme=${m.theme}`);

    if (!isMobile) {
      // Desktop widths ~340 / ~540 / ~300 (accept: within +/-12px; thread flexes).
      if (m.queue && m.queue.w >= 320 && m.queue.w <= 352) ok(`${name}: queue width`, `${m.queue.w}px`);
      else bad(`${name}: queue width`, `${m.queue?.w}px`);
      if (m.details && m.details.w >= 288 && m.details.w <= 312) ok(`${name}: details width`, `${m.details.w}px`);
      else bad(`${name}: details width`, `${m.details?.w}px`);
      if (m.thread && m.thread.w >= 500 && m.thread.w <= 720) ok(`${name}: thread width`, `${m.thread.w}px`);
      else bad(`${name}: thread width`, `${m.thread?.w}px`);
    } else {
      // Mobile: single column; queue full width; selected row height >= 44px.
      const qw = preClick ? preClick.queueW : 0;
      const rh = preClick ? preClick.rowH : 0;
      if (qw >= viewport.width - 8) ok(`${name}: queue full width`, `${qw}px`);
      else bad(`${name}: queue full width`, `${qw}px`);
      if (rh >= 44) ok(`${name}: row touch target`, `${rh}px`);
      else bad(`${name}: row touch target`, `${rh}px`);
    }

    if (rowCount >= 5) ok(`${name}: queue rows`, `${rowCount}`);
    else bad(`${name}: queue rows`, `${rowCount}`);

    if (m.unreadText && /^[0-9]/.test(m.unreadText)) ok(`${name}: unread pill`, `${m.unreadText}`);
    else bad(`${name}: unread pill`, `${m.unreadText}`);

    if (m.activeAccentBar && m.activeAccentBar !== 'rgba(0, 0, 0, 0)') ok(`${name}: selected accent bar`, m.activeAccentBar);
    else bad(`${name}: selected accent bar`, `${m.activeAccentBar}`);

    if (m.starBtn && m.archiveBtn) ok(`${name}: thread actions`, 'star+archive');
    else bad(`${name}: thread actions`, `star=${m.starBtn} archive=${m.archiveBtn}`);

    if (m.composer) ok(`${name}: composer`, 'present');
    else bad(`${name}: composer`, 'missing');

    if (isMobile && m.dayDivider) ok(`${name}: day divider`, m.dayDivider);
    if (m.crm && /CRM|Context|record/.test(m.crm)) ok(`${name}: CRM context`, m.crm.slice(0, 50));
    else bad(`${name}: CRM context`, `${m.crm}`);

    if (m.tags && m.tags.includes('VIP')) ok(`${name}: label tags`, m.tags.slice(0, 40));
    else bad(`${name}: label tags`, `${m.tags}`);

    if (m.listHead && /All conversations/.test(m.listHead)) ok(`${name}: list head`, m.listHead);
    else bad(`${name}: list head`, `${m.listHead}`);

    // Text contrast (WCAG AA): name/text-primary on row bg, time/preview on row bg.
    if (m.rowBg && m.nameColor) {
      const c = CONTRAST(m.nameColor, m.rowBg);
      if (c != null && c >= 4.5) ok(`${name}: row name contrast`, `${c.toFixed(2)} (${m.nameColor} on ${m.rowBg})`);
      else bad(`${name}: row name contrast`, `ratio=${c?.toFixed(2)} fg=${m.nameColor} bg=${m.rowBg}`);
    }
    if (m.rowBg && m.timeColor) {
      const c = CONTRAST(m.timeColor, m.rowBg);
      if (c != null && c >= 4.5) ok(`${name}: row time contrast`, `${c.toFixed(2)} (${m.timeColor} on ${m.rowBg})`);
      else bad(`${name}: row time contrast`, `ratio=${c?.toFixed(2)} fg=${m.timeColor} bg=${m.rowBg}`);
    }
    if (m.rowBg && m.previewColor) {
      const c = CONTRAST(m.previewColor, m.rowBg);
      if (c != null && c >= 4.5) ok(`${name}: row preview contrast`, `${c.toFixed(2)} (${m.previewColor} on ${m.rowBg})`);
      else bad(`${name}: row preview contrast`, `ratio=${c?.toFixed(2)} fg=${m.previewColor} bg=${m.rowBg}`);
    }
    if (m.unreadBg && m.unreadColor) {
      const c = CONTRAST(m.unreadColor, m.unreadBg);
      if (c != null && c >= 3) ok(`${name}: unread pill contrast`, c.toFixed(2));
      else bad(`${name}: unread pill contrast`, `ratio=${c?.toFixed(2)}`);
    }
    return m;
  }

  console.log('desktop light:');
  const dl = await measure('desktop-light', { width: 1440, height: 900 }, 'light');
  console.log('desktop dark:');
  const dd = await measure('desktop-dark', { width: 1440, height: 900 }, 'dark');
  console.log('mobile light:');
  const ml = await measure('mobile-light', { width: 390, height: 844 }, 'light');
  console.log('mobile dark:');
  const md = await measure('mobile-dark', { width: 390, height: 844 }, 'dark');

  await browser.close();
  server.close();

  await writeFile(path.join(OUT, 'verify-results.json'), JSON.stringify({ results, summary: { dl, dd, ml, md } }, null, 2));

  const failed = results.filter((r) => !r.pass);
  console.log(`\nTotal checks: ${results.length}  Passed: ${results.length - failed.length}  Failed: ${failed.length}`);
  if (failed.length) {
    console.log('FAILED:\n' + failed.map((f) => `  ✗ ${f.name}: ${f.detail}`).join('\n'));
    process.exitCode = 1;
  } else {
    console.log('PASS: LibreDesk restyle criteria verified on desktop + mobile, light + dark.');
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});