import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    // api.test.ts builds the application first.
    testTimeout: 30_000,
    hookTimeout: 240_000,
  },
});
