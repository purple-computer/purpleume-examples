import { reactRouter } from '@react-router/dev/vite';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // The React Router plugin is for the app; the unit tests call loaders and
  // actions directly and do not need it.
  plugins: process.env.VITEST ? [] : [reactRouter()],
  test: {
    include: ['test/**/*.test.ts'],
  },
});
