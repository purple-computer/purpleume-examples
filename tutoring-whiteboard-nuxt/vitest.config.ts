import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// board, lessons and useLesson tests call the plain functions directly;
// api.test.ts builds the application first and calls its routes over HTTP.
export default defineConfig({
  resolve: { alias: { '~': fileURLToPath(new URL('./app', import.meta.url)) } },
  test: {
    include: ['test/**/*.test.ts'],
    testTimeout: 30_000,
    hookTimeout: 240_000,
  },
});
