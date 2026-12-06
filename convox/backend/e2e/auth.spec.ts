import { test, expect, request } from '@playwright/test';

const API_BASE = process.env.API_BASE || 'http://localhost:3001';
const FRONTEND_URL = process.env.BASE_URL || 'http://localhost:3000';

const TEST_USER = {
  accountName: `E2E Test ${Date.now()}`,
  displayName: 'E2E Tester',
  email: `e2e-${Date.now()}@convocx-test.com`,
  password: 'TestPass123!',
};
const BAD_EMAIL = `bad-${Date.now()}@nope.com`;
const SHORT_PASS = 'short';
const WRONG_PASS = 'WrongPass456!';

let testToken: string | null = null;

test.describe('Auth E2E', () => {
  test.describe('Registration', () => {
    test('register creates account and returns token', async () => {
      const api = await request.newContext();
      const res = await api.post(`${API_BASE}/api/auth/register`, {
        data: TEST_USER,
      });
      expect(res.status()).toBe(201);

      const body = await res.json();
      expect(body.token).toBeTruthy();
      expect(body.user.email).toBe(TEST_USER.email);
      expect(body.account.plan).toBe('starter');
      expect(body.account.planStatus).toBe('active');
      expect(body.account.limits.channels).toBe(1);
      testToken = body.token;
    });

    test('register fails with existing email', async () => {
      const api = await request.newContext();
      const res = await api.post(`${API_BASE}/api/auth/register`, {
        data: TEST_USER,
      });
      expect(res.status()).toBe(409);
      const body = await res.json();
      expect(body.error).toContain('already exists');
    });

    test('register fails with short password', async () => {
      const api = await request.newContext();
      const res = await api.post(`${API_BASE}/api/auth/register`, {
        data: { ...TEST_USER, email: BAD_EMAIL, password: SHORT_PASS },
      });
      expect(res.status()).toBe(422);
      const body = await res.json();
      expect(body.error).toBe('Validation failed');
      expect(body.details[0].message).toContain('8 characters');
    });

    test('register fails without required fields', async () => {
      const api = await request.newContext();
      const res = await api.post(`${API_BASE}/api/auth/register`, {
        data: { email: BAD_EMAIL },
      });
      expect(res.status()).toBe(422);
      const body = await res.json();
      expect(body.error).toBe('Validation failed');
      // Zod v4 reports missing fields as invalid_type ("expected ..., received undefined")
      const fields = body.details.map((d: { field: string }) => d.field);
      expect(fields).toContain('accountName');
      expect(fields).toContain('password');
    });
  });

  test.describe('Login', () => {
    test('login succeeds with correct credentials', async () => {
      const api = await request.newContext();
      const res = await api.post(`${API_BASE}/api/auth/login`, {
        data: { email: TEST_USER.email, password: TEST_USER.password },
      });
      expect(res.status()).toBe(200);
      const body = await res.json();
      expect(body.token).toBeTruthy();
      expect(body.user.email).toBe(TEST_USER.email);
      testToken = body.token;
    });

    test('login fails with wrong password', async () => {
      const api = await request.newContext();
      const res = await api.post(`${API_BASE}/api/auth/login`, {
        data: { email: TEST_USER.email, password: WRONG_PASS },
      });
      expect(res.status()).toBe(401);
      const body = await res.json();
      expect(body.error).toContain('Invalid email or password');
    });

    test('login fails with non-existent email', async () => {
      const api = await request.newContext();
      const res = await api.post(`${API_BASE}/api/auth/login`, {
        data: { email: BAD_EMAIL, password: TEST_USER.password },
      });
      expect(res.status()).toBe(401);
      const body = await res.json();
      expect(body.error).toContain('Invalid email or password');
    });

    test('login fails with missing fields', async () => {
      const api = await request.newContext();
      const res = await api.post(`${API_BASE}/api/auth/login`, {
        data: { email: TEST_USER.email },
      });
      expect(res.status()).toBe(422);
      const body = await res.json();
      expect(body.error).toBe('Validation failed');
      // Zod v4 reports missing fields as invalid_type ("expected ..., received undefined")
      const fields = body.details.map((d: { field: string }) => d.field);
      expect(fields).toContain('password');
    });
  });

  test.describe('Auth state', () => {
    test('GET /me returns user info with valid token', async () => {
      const token = testToken || await getToken();
      const api = await request.newContext();
      const res = await api.get(`${API_BASE}/api/auth/me`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(res.status()).toBe(200);
      const body = await res.json();
      expect(body.user).toBeDefined();
      expect(body.user.email).toBe(TEST_USER.email);
      expect(body.account).toBeDefined();
    });

    test('GET /me returns 401 without token', async () => {
      const api = await request.newContext();
      const res = await api.get(`${API_BASE}/api/auth/me`);
      expect(res.status()).toBe(401);
    });

    test('GET /me returns 401 with invalid token', async () => {
      const api = await request.newContext();
      const res = await api.get(`${API_BASE}/api/auth/me`, {
        headers: { Authorization: 'Bearer invalid-token-here' },
      });
      expect(res.status()).toBe(401);
    });
  });

  test.describe('Registration UI', () => {
    test('registration page renders form', async ({ page }) => {
      await page.goto('/register');
      await expect(page.getByRole('heading', { name: 'ConvoCX' })).toBeVisible({ timeout: 10000 });
      await expect(page.getByRole('button', { name: 'Create Account' })).toBeVisible();
      await expect(page.getByPlaceholder('My Company')).toBeVisible();
      await expect(page.getByPlaceholder('you@example.com')).toBeVisible();
      await expect(page.getByPlaceholder('At least 8 characters')).toBeVisible();
      await expect(page.getByPlaceholder('Re-enter password')).toBeVisible();
    });

    test('registration page shows password mismatch error', async ({ page }) => {
      await page.goto('/register');
      await page.fill('input[placeholder="My Company"]', 'Test Co');
      await page.fill('input[placeholder="you@example.com"]', 'test@test.com');
      await page.fill('input[placeholder="At least 8 characters"]', 'password123');
      await page.fill('input[placeholder="Re-enter password"]', 'different123');
      await page.click('button[type="submit"]');
      await expect(page.getByText('Passwords do not match')).toBeVisible({ timeout: 5000 });
    });

    test('registration page has sign-in link', async ({ page }) => {
      await page.goto('/register');
      const link = page.getByText('Sign in').first();
      await expect(link).toBeVisible();
      expect(await link.getAttribute('href')).toBe('/login');
    });
  });

  test.describe('Login UI', () => {
    test('login page renders form', async ({ page }) => {
      await page.goto('/login');
      await expect(page.getByRole('heading', { name: 'ConvoCX' })).toBeVisible({ timeout: 10000 });
      await expect(page.getByPlaceholder('you@company.com')).toBeVisible();
      await expect(page.getByPlaceholder('Enter your password')).toBeVisible();
    });

    test('login page shows error with bad credentials', async ({ page }) => {
      await page.goto('/login');
      await page.fill('input[placeholder="you@company.com"]', 'no@user.com');
      await page.fill('input[placeholder="Enter your password"]', 'wrong');
      await page.click('button[type="submit"]');
      const alert = page.getByRole('alert');
      await expect(alert).toBeVisible({ timeout: 10000 });
      await expect(alert).toContainText(/invalid/i);
    });

    test('login page has sign-up link', async ({ page }) => {
      await page.goto('/login');
      const link = page.getByText('Sign up').first();
      await expect(link).toBeVisible();
      expect(await link.getAttribute('href')).toBe('/register');
    });
  });

  test.describe('Onboarding UI', () => {
    test('onboarding page redirects to login when not authenticated', async ({ page }) => {
      await page.goto('/onboarding');
      await expect(page.getByText(/sign up or log in/i)).toBeVisible({ timeout: 10000 });
    });
  });

  test.describe('Protected routes', () => {
    test('dashboard redirects to /login when not authenticated', async ({ page }) => {
      await page.goto('/dashboard');
      // CON-548: ProtectedRoute now gates /dashboard at the route level, so
      // unauthenticated users redirect to /login instead of staying on a
      // public-rendered dashboard.
      await expect(page).toHaveURL(/\/login/, { timeout: 10000 });
    });
  });
});

async function getToken(): Promise<string> {
  const api = await request.newContext();
  const res = await api.post(`${API_BASE}/api/auth/login`, {
    data: { email: TEST_USER.email, password: TEST_USER.password },
  });
  if (res.status() === 200) {
    const body = await res.json();
    return body.token;
  }
  // Fallback: register
  const reg = await api.post(`${API_BASE}/api/auth/register`, {
    data: TEST_USER,
  });
  const regBody = await reg.json();
  return regBody.token;
}
