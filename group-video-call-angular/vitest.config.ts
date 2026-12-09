import { defineConfig } from 'vitest/config';

// The tests of api/ and of the grid and speaker rules. The directive is tested by `ng test`.
export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
  },
});
