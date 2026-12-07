import { test, expect, request } from '@playwright/test';

const API_BASE = process.env.API_BASE || 'http://localhost:3001';
const FRONTEND_URL = process.env.BASE_URL || 'http://localhost:3000';

let testToken: string | null = null;

const TEST_USER = {
  accountName: `InboxTest ${Date.now()}`,
  email: `inbox-e2e-${Date.now()}@convocx-test.com`,
  password: 'TestPass123!',
};

test.describe('Inbox E2E', () => {
  test.beforeAll(async () => {
    const api = await request.newContext();
    const loginRes = await api.post(`${API_BASE}/api/auth/register`, {
      data: TEST_USER,
    });
    if (loginRes.status() === 201 || loginRes.status() === 200) {
      const body = await loginRes.json();
      testToken = body.token;
    } else {
      const loginRes2 = await api.post(`${API_BASE}/api/auth/login`, {
        data: { email: TEST_USER.email, password: TEST_USER.password },
      });
      if (loginRes2.status() === 200) {
        const body = await loginRes2.json();
        testToken = body.token;
      }
    }
  });

  test.describe('Conversations API', () => {
    test('GET /api/conversations returns data (native listing)', async ({ request }) => {
      if (!testToken) {
        test.skip();
        return;
      }
      const res = await request.get(`${API_BASE}/api/conversations`, {
        headers: { Authorization: `Bearer ${testToken}` },
      });
      expect(res.status()).toBe(200);
      const body = await res.json();
      expect(body).toHaveProperty('data');
      expect(body).toHaveProperty('total');
    });

    test('GET /api/conversations returns 401 without token', async ({ request }) => {
      const res = await request.get(`${API_BASE}/api/conversations`);
      expect(res.status()).toBe(401);
    });

    test('GET /api/conversations/:id returns 400 for non-numeric id', async ({ request }) => {
      if (!testToken) {
        test.skip();
        return;
      }
      const res = await request.get(`${API_BASE}/api/conversations/not-a-number`, {
        headers: { Authorization: `Bearer ${testToken}` },
      });
      expect(res.status()).toBe(400);
      const body = await res.json();
      expect(body.error).toContain('Invalid');
    });

    test('GET /api/conversations/:id/messages returns 400 for non-numeric id', async ({ request }) => {
      if (!testToken) {
        test.skip();
        return;
      }
      const res = await request.get(`${API_BASE}/api/conversations/abc/messages`, {
        headers: { Authorization: `Bearer ${testToken}` },
      });
      expect(res.status()).toBe(400);
      const body = await res.json();
      expect(body.error).toContain('Invalid');
    });

    test('POST /api/conversations/:id/messages validates body', async ({ request }) => {
      if (!testToken) {
        test.skip();
        return;
      }
      const res = await request.post(`${API_BASE}/api/conversations/1/messages`, {
        headers: { Authorization: `Bearer ${testToken}` },
        data: {},
      });
      // Either 400 (validation) or 404 (unknown conversation). Never 500.
      expect(res.status()).not.toBe(500);
    });

    test('GET /api/conversations/inboxes returns inbox list', async ({ request }) => {
      if (!testToken) {
        test.skip();
        return;
      }
      const res = await request.get(`${API_BASE}/api/conversations/inboxes`, {
        headers: { Authorization: `Bearer ${testToken}` },
      });
      expect(res.status()).toBe(200);
      const body = await res.json();
      expect(body).toHaveProperty('inboxes');
    });

    test('GET /api/conversations supports status filter', async ({ request }) => {
      if (!testToken) {
        test.skip();
        return;
      }
      const res = await request.get(`${API_BASE}/api/conversations?status=open`, {
        headers: { Authorization: `Bearer ${testToken}` },
      });
      expect(res.status()).toBe(200);
    });

    test('GET /api/conversations supports inbox_id filter', async ({ request }) => {
      if (!testToken) {
        test.skip();
        return;
      }
      const res = await request.get(`${API_BASE}/api/conversations?inbox_id=1`, {
        headers: { Authorization: `Bearer ${testToken}` },
      });
      expect(res.status()).toBe(200);
    });

    test('GET /api/conversations supports channel_id filter', async ({ request }) => {
      if (!testToken) {
        test.skip();
        return;
      }
      const res = await request.get(`${API_BASE}/api/conversations?channel_id=test-channel`, {
        headers: { Authorization: `Bearer ${testToken}` },
      });
      expect(res.status()).toBe(200);
      const body = await res.json();
      expect(body).toHaveProperty('data');
      expect(body).toHaveProperty('total');
    });

    test('GET /api/conversations supports assigned_to filter', async ({ request }) => {
      if (!testToken) {
        test.skip();
        return;
      }
      const res = await request.get(`${API_BASE}/api/conversations?assigned_to=test-user`, {
        headers: { Authorization: `Bearer ${testToken}` },
      });
      expect(res.status()).toBe(200);
      const body = await res.json();
      expect(body).toHaveProperty('data');
    });

    test('GET /api/conversations supports date_from filter', async ({ request }) => {
      if (!testToken) {
        test.skip();
        return;
      }
      const res = await request.get(`${API_BASE}/api/conversations?date_from=2025-01-01`, {
        headers: { Authorization: `Bearer ${testToken}` },
      });
      expect(res.status()).toBe(200);
    });

    test('GET /api/conversations supports date_to filter', async ({ request }) => {
      if (!testToken) {
        test.skip();
        return;
      }
      const res = await request.get(`${API_BASE}/api/conversations?date_to=2025-12-31`, {
        headers: { Authorization: `Bearer ${testToken}` },
      });
      expect(res.status()).toBe(200);
    });

    test('GET /api/conversations supports starred_ids filter', async ({ request }) => {
      if (!testToken) {
        test.skip();
        return;
      }
      const res = await request.get(`${API_BASE}/api/conversations?starred_ids=1,2`, {
        headers: { Authorization: `Bearer ${testToken}` },
      });
      expect(res.status()).toBe(200);
    });

    test('GET /api/conversations supports archived_ids filter', async ({ request }) => {
      if (!testToken) {
        test.skip();
        return;
      }
      const res = await request.get(`${API_BASE}/api/conversations?archived_ids=3,4`, {
        headers: { Authorization: `Bearer ${testToken}` },
      });
      expect(res.status()).toBe(200);
    });

    test('GET /api/conversations supports combined filters', async ({ request }) => {
      if (!testToken) {
        test.skip();
        return;
      }
      const res = await request.get(
        `${API_BASE}/api/conversations?status=open&channel_id=chan-1&date_from=2025-01-01&date_to=2025-12-31`,
        { headers: { Authorization: `Bearer ${testToken}` } },
      );
      expect(res.status()).toBe(200);
      const body = await res.json();
      expect(body).toHaveProperty('data');
      expect(body).toHaveProperty('total');
    });
  });

  test.describe('Messaging API (native)', () => {
    test('POST to unknown conversation returns 404', async ({ request }) => {
      if (!testToken) {
        test.skip();
        return;
      }
      const res = await request.post(`${API_BASE}/api/conversations/11111111-1111-4111-8111-111111111111/messages`, {
        headers: { Authorization: `Bearer ${testToken}` },
        data: { body: 'Hello from E2E test!' },
      });
      expect(res.status()).toBe(404);
    });

    test('POST with empty body returns 422 (validation)', async ({ request }) => {
      if (!testToken) {
        test.skip();
        return;
      }
      const res = await request.post(`${API_BASE}/api/conversations/11111111-1111-4111-8111-111111111111/messages`, {
        headers: { Authorization: `Bearer ${testToken}` },
        data: {},
      });
      expect(res.status()).toBe(422);
    });

    test('POST with whitespace-only body returns 422 (blank text fails validation)', async ({ request }) => {
      if (!testToken) {
        test.skip();
        return;
      }
      const res = await request.post(`${API_BASE}/api/conversations/11111111-1111-4111-8111-111111111111/messages`, {
        headers: { Authorization: `Bearer ${testToken}` },
        data: { body: '   ' },
      });
      expect(res.status()).toBe(422);
    });
  });

  test.describe('Inbox UI', () => {
    test('inbox page renders when authenticated', async ({ page }) => {
      if (!testToken) {
        test.skip();
        return;
      }
      await page.goto(FRONTEND_URL);
      await page.evaluate((token) => {
        localStorage.setItem('convox_token', token);
      }, testToken);
      await page.goto('/inbox');
      // The inbox page always shows the conversation list sidebar with its
      // search box (plus the empty state when the workspace has no
      // conversations yet). Assert the search box directly: pairing it with
      // the empty-state text in one locator trips strict mode when both show.
      await expect(page.getByRole('searchbox', { name: 'Search conversations' })).toBeVisible({
        timeout: 10000,
      });
    });

    test('inbox page shows the compose area when conversation selected', async ({ page }) => {
      if (!testToken) {
        test.skip();
        return;
      }
      await page.goto(FRONTEND_URL);
      await page.evaluate((token) => {
        localStorage.setItem('convox_token', token);
      }, testToken);
      await page.goto('/inbox');
      // Native inbox starts empty for a fresh account: either the empty
      // state shows, or (seeded workspace) a conversation can be selected
      // to reveal the composer.
      const emptyState = page.getByText(/No conversations/i);
      const options = page.locator('[role="listbox"] [role="option"]');
      await expect(emptyState.or(options.first())).toBeVisible({ timeout: 10000 });
      if (await options.count() > 0) {
        await options.first().click();
        // Check if the compose input is visible (WebSocket disconnects make it disabled)
        await expect(page.getByTestId('message-composer').or(page.locator('textarea, input[placeholder*="message" i]'))).toBeVisible({
          timeout: 10000,
        });
      }
    });

    test('search input is visible in inbox', async ({ page }) => {
      if (!testToken) {
        test.skip();
        return;
      }
      await page.goto(FRONTEND_URL);
      await page.evaluate((token) => {
        localStorage.setItem('convox_token', token);
      }, testToken);
      await page.goto('/inbox');
      const searchInput = page.locator('input[placeholder*="Search"]');
      await expect(searchInput).toBeVisible({ timeout: 10000 });
    });
  });
});
