import { defineConfig } from 'vitest/config';

// The tests of api/ and of the board logic. The Angular parts are tested by `ng test`.
export default defineConfig({
  test: {
    include: ['test/**/*.test.{ts,js}'],
  },
});
