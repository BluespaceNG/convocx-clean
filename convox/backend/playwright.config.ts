import { defineConfig, devices } from '@playwright/test';

const BASE_URL = process.env.BASE_URL || 'http://localhost:3000';
const API_BASE = process.env.API_BASE || 'http://localhost:3001';
const CI = !!process.env.CI;

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: CI,
  retries: CI ? 2 : 0,
  workers: CI ? 1 : undefined,
  reporter: CI ? 'github' : 'list',
  use: {
    baseURL: BASE_URL,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    extraHTTPHeaders: CI ? {} : {},
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
    // Mobile projects run on WebKit (iPhone device descriptors). CI only installs
    // Chromium, so these projects run locally only — see bedaf26 (CON-21).
    ...(CI ? [] : [
      {
        name: 'mobile-375',
        use: {
          ...devices['iPhone SE'],
          viewport: { width: 375, height: 667 },
        },
      },
      {
        name: 'mobile-414',
        use: {
          ...devices['iPhone 11'],
          viewport: { width: 414, height: 896 },
        },
      },
    ]),
  ],
  webServer: CI
    ? []
    : [
        {
          command: 'npx tsx ../e2e/mock-portal.ts',
          port: 3005,
          reuseExistingServer: true,
          timeout: 15000,
        },
        {
          command: 'npx tsx src/index.ts',
          url: 'http://localhost:3001/api/health/live',
          reuseExistingServer: true,
          timeout: 30000,
          // Relax auth/API rate limits so the suite doesn't DoS itself (CON-464)
          env: {
            RATE_LIMIT_REGISTER_MAX: '1000',
            RATE_LIMIT_LOGIN_MAX: '1000',
            RATE_LIMIT_GENERAL_MAX: '10000',
          },
        },
      ],
});
