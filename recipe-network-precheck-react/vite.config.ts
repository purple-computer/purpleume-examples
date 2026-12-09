import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  test: {
    // Components are tested in jsdom; the files in api/ say `@vitest-environment node`.
    environment: 'jsdom',
    include: ['test/**/*.test.{js,ts,tsx}'],
  },
});
