import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// The unit tests call the plain functions in server/lib and app/utils
// directly; api.test.ts builds the application first and calls its routes.
export default defineConfig({
  resolve: { alias: { '~': fileURLToPath(new URL('./app', import.meta.url)) } },
  test: {
    include: ['test/**/*.test.ts'],
    testTimeout: 30_000,
    hookTimeout: 300_000,
  },
});
