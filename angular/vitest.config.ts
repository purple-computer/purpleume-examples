import { defineConfig } from 'vitest/config';

// The tests of api/token.ts. The Angular components are tested by `ng test`.
export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
  },
});
