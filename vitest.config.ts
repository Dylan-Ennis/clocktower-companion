import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)), 'server-only': fileURLToPath(new URL('./src/test/server-only-stub.ts', import.meta.url)) } },
  test: {
    environment: 'node', globals: true, include: ['src/**/*.test.ts'],
    // On real Postgres (npm run test:pg) each test clones a database: fewer files at once, more time.
    testTimeout: process.env.TEST_DATABASE_URL ? 120_000 : 30_000,
    hookTimeout: process.env.TEST_DATABASE_URL ? 120_000 : 30_000,
    maxWorkers: process.env.TEST_DATABASE_URL ? 3 : undefined,
    // npm run test:pg: build the migrated template once, and close each file's databases after it.
    globalSetup: ['./src/test/pgGlobalSetup.ts'],
    setupFiles: ['./src/test/closeDbs.ts'],
  },
});
