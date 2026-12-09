import { defineConfig } from 'vitest/config';

// JSX is compiled for Preact from tsconfig.json (jsxImportSource), so no
// framework plugin is needed. In development, server/index.ts runs Vite inside
// itself (middleware mode), so /api/token and the page share one origin.
// `npm run build` writes the static page to dist/.
export default defineConfig({
  build: { target: 'es2022' },
  test: {
    include: ['test/**/*.test.ts'],
  },
});
