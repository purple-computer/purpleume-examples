import { defineConfig } from 'vitest/config';

// In development, server/index.ts runs Vite inside itself (middleware mode),
// so /api/token and the demo page share one origin and no proxy is needed.
// `npm run build` writes the demo page and the element to dist/.
export default defineConfig({
  build: { target: 'es2022' },
  test: {
    include: ['test/**/*.test.ts'],
  },
});
