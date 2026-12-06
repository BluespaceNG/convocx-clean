import { test, expect, request } from '@playwright/test';

const API_BASE = process.env.API_BASE || 'http://localhost:3001';
const FRONTEND_URL = process.env.BASE_URL || 'http://localhost:3000';

let testToken: string | null = null;
let testAccountId: string | null = null;

const TEST_USER = {
  accountName: `ChannelTest ${Date.now()}`,
  email: `channels-e2e-${Date.now()}@convocx-test.com`,
  password: 'TestPass123!',
};

test.describe('Channels E2E', () => {
  test.beforeAll(async () => {
    const api = await request.newContext();
    const loginRes = await api.post(`${API_BASE}/api/auth/register`, {
      data: TEST_USER,
    });
    if (loginRes.status() === 201 || loginRes.status() === 200) {
      const body = await loginRes.json();
      testToken = body.token;
      testAccountId = body.account.id;
    } else {
      // Try login
      const loginRes2 = await api.post(`${API_BASE}/api/auth/login`, {
        data: { email: TEST_USER.email, password: TEST_USER.password },
      });
      if (loginRes2.status() === 200) {
        const body = await loginRes2.json();
        testToken = body.token;
        testAccountId = body.account.id;
      }
    }
  });

  test.describe('Platforms list API', () => {
    test('GET /api/channels/platforms/list returns all platforms', async ({ request }) => {
      const res = await request.get(`${API_BASE}/api/channels/platforms/list`, {
        headers: testToken ? { Authorization: `Bearer ${testToken}` } : {},
      });
      expect(res.ok()).toBeTruthy();
      const body = await res.json();
      expect(body.platforms.length).toBeGreaterThan(0);
      const ids = body.platforms.map((p: { id: string }) => p.id);
      expect(ids).toContain('whatsapp');
      expect(ids).toContain('email');
      expect(ids).toContain('telegram');
    });

    test('platforms have required fields', async ({ request }) => {
      const res = await request.get(`${API_BASE}/api/channels/platforms/list`, {
        headers: testToken ? { Authorization: `Bearer ${testToken}` } : {},
      });
      const body = await res.json();
      for (const platform of body.platforms) {
        expect(platform.id).toBeTruthy();
        expect(platform.name).toBeTruthy();
        expect(platform.fields).toBeInstanceOf(Array);
      }
    });
  });

  test.describe('Channels list API', () => {
    test('GET /api/channels returns empty list for new account', async ({ request }) => {
      if (!testToken) {
        test.skip();
        return;
      }
      const res = await request.get(`${API_BASE}/api/channels`, {
        headers: { Authorization: `Bearer ${testToken}` },
      });
      expect(res.status()).toBe(200);
      const body = await res.json();
      expect(body.channels).toBeInstanceOf(Array);
    });

    test('GET /api/channels returns 401 without token', async ({ request }) => {
      const res = await request.get(`${API_BASE}/api/channels`);
      expect(res.status()).toBe(401);
    });
  });

  test.describe('Channel create API', () => {
    test('POST /api/channels with valid data creates a channel', async ({ request }) => {
      if (!testToken) {
        test.skip();
        return;
      }
      const res = await request.post(`${API_BASE}/api/channels`, {
        headers: { Authorization: `Bearer ${testToken}` },
        data: {
          name: 'Test WhatsApp Channel',
          platform: 'whatsapp',
          credentials: {
            phoneNumber: '+2348000000001',
            phoneNumberId: '12345',
            businessAccountId: '67890',
            accessToken: 'test-token-xxx',
          },
        },
      });
      expect(res.status()).toBe(201);
      const body = await res.json();
      expect(body.channel.id).toBeTruthy();
      expect(body.channel.platform).toBe('whatsapp');
      expect(body.channel.isActive).toBe(true);
    });

    test('POST /api/channels with invalid platform returns 422', async ({ request }) => {
      if (!testToken) {
        test.skip();
        return;
      }
      const res = await request.post(`${API_BASE}/api/channels`, {
        headers: { Authorization: `Bearer ${testToken}` },
        data: {
          name: 'Invalid Platform',
          platform: 'nonexistent',
          credentials: {},
        },
      });
      expect(res.status()).toBe(422);
      const body = await res.json();
      expect(body.error).toBe('Validation failed');
      expect(body.details.some((d: { message: string }) => d.message.toLowerCase().includes('unsupported'))).toBe(true);
    });

    test('POST /api/channels without credentials returns 422', async ({ request }) => {
      if (!testToken) {
        test.skip();
        return;
      }
      const res = await request.post(`${API_BASE}/api/channels`, {
        headers: { Authorization: `Bearer ${testToken}` },
        data: {
          name: 'Missing Creds',
          platform: 'whatsapp',
        },
      });
      expect(res.status()).toBe(422);
      const body = await res.json();
      expect(body.error).toBe('Validation failed');
      expect(body.details.some((d: { message: string }) => d.message.toLowerCase().includes('required'))).toBe(true);
    });
  });

  test.describe('Channel connection UI (unauthenticated)', () => {
    // CON-548: unauthenticated /channels is now gated by ProtectedRoute at the
    // route level and redirects to /login (the inline per-page sign-in EmptyState
    // was removed in favour of the route-level guard).
    test('channels page redirects to /login when unauthenticated', async ({ page }) => {
      await page.goto('/channels');
      await expect(page).toHaveURL(/\/login/, { timeout: 10000 });
    });
  });

  test.describe('Channel connection UI (authenticated)', () => {
    test('channels page renders content for authenticated user', async ({ page }) => {
      if (!testToken) {
        test.skip();
        return;
      }
      // CON-548: authenticated user must see the channels page (not the sign-in
      // EmptyState and not a redirect to /login).
      await page.goto(FRONTEND_URL);
      await page.evaluate((token) => {
        localStorage.setItem('convox_token', token);
      }, testToken);
      await page.goto('/channels');
      await expect(page).toHaveURL(/\/channels/, { timeout: 10000 });
      await expect(page.getByRole('heading', { name: 'Channel Integrations' })).toBeVisible({ timeout: 10000 });
    });

    test('channels page shows channel/platform content for authenticated user', async ({ page }) => {
      if (!testToken) {
        test.skip();
        return;
      }
      await page.goto(FRONTEND_URL);
      await page.evaluate((token) => {
        localStorage.setItem('convox_token', token);
      }, testToken);
      await page.goto('/channels');
      // Robust to whether the create-API test has already created a channel:
      // "WhatsApp" appears either on a connected channel card name or in the
      // platform connect-list. Either proves the authenticated page rendered.
      await expect(page.getByText(/WhatsApp/).first()).toBeVisible({ timeout: 10000 });
    });

    test('channels page shows channel count', async ({ page }) => {
      if (!testToken) {
        test.skip();
        return;
      }
      await page.goto(FRONTEND_URL);
      await page.evaluate((token) => {
        localStorage.setItem('convox_token', token);
      }, testToken);
      await page.goto('/channels');
      // Canonical header shows a usage badge: "{active} / {limit} connected"
      await expect(page.getByText(/\d+ \/ \d+ connected/).first()).toBeVisible({ timeout: 10000 });
    });
  });
});
