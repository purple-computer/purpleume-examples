import { defineConfig } from 'vitest/config';

// The tests call the plain functions in server/lib and app/composables
// directly, without building the Nuxt application.
export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
  },
});
