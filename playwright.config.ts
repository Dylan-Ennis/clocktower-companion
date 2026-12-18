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
  use: { baseURL: 'http://localhost:3100', ...devices['Desktop Chrome'] },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
  // Its own server on port 3100 with no DATABASE_URL, so it never writes to a Supabase project
  // even when .env.local has one.
  webServer: {
    command: 'npx next dev -p 3100',
    url: 'http://localhost:3100',
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      DATABASE_URL: '',
      NEXT_PUBLIC_SUPABASE_URL: '',
      NEXT_PUBLIC_SUPABASE_ANON_KEY: '',
      SUPABASE_SERVICE_ROLE_KEY: '',
      ALLOW_UNRELEASED_SCRIPTS: '1',
      NEXT_PUBLIC_ALLOW_UNRELEASED_SCRIPTS: '1',
    },
  },
});
