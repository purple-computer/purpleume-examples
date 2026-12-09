import { defineConfig } from 'vitest/config';

// The tests of api/ (store, functions). The directive is tested by `ng test`.
export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
  },
});
