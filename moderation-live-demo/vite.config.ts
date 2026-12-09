import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  // The dev server's live reload socket (npm run dev). Change it if the port is taken.
  server: { hmr: { port: 4403 } },
  test: {
    // Components are tested in jsdom; the files in api/ say `@vitest-environment node`.
    environment: 'jsdom',
    include: ['test/**/*.test.{js,ts,tsx}'],
  },
});
