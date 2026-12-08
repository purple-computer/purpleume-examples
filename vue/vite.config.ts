import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vitest/config';

// In development, server/index.ts runs Vite inside itself (middleware mode),
// so /api/token and the page share one origin and no proxy is needed.
// `npm run build` writes the static app to dist/.
export default defineConfig({
  plugins: [vue()],
  build: { target: 'es2022' },
  test: {
    include: ['test/**/*.test.ts'],
  },
});
