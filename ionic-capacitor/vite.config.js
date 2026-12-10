import { defineConfig } from 'vite';

// The build goes to dist/, which `cap sync` copies into the Android and iOS projects.
export default defineConfig({
  build: { outDir: 'dist', target: 'es2022' },
  server: { port: 5173 },
});
