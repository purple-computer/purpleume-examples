import { defineConfig } from 'vitest/config';

// The tests of api/ and of the stage store. The directive is tested by `ng test`.
export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
  },
});
