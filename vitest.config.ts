import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)), 'server-only': fileURLToPath(new URL('./src/test/server-only-stub.ts', import.meta.url)) } },
  test: { environment: 'node', globals: true, include: ['src/**/*.test.ts'], testTimeout: 30_000, hookTimeout: 30_000 },
});
