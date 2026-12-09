import { defineConfig } from 'vitest/config';

// The tests of api/ (the functions and the queue). The directive and the chat helpers are tested by `ng test`.
export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
  },
});
