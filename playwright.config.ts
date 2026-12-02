import { defineConfig, devices } from '@playwright/test';

/**
 * One full game in real browsers (npm run e2e). Runs against `npm run dev`, which uses the
 * in-memory database when DATABASE_URL isn't set, so it never touches real data.
 */
export default defineConfig({
  testDir: './e2e',
  timeout: 5 * 60_000,
  expect: { timeout: 20_000 },
  workers: 1,
  reporter: 'list',
  use: { baseURL: 'http://localhost:3000', ...devices['Desktop Chrome'] },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
  webServer: { command: 'npm run dev', url: 'http://localhost:3000', reuseExistingServer: true, timeout: 120_000 },
});
