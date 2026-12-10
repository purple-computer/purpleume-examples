import { defineConfig } from 'vite';

// `tauri dev` opens http://localhost:1420; `tauri build` packs dist/.
export default defineConfig({
  clearScreen: false,
  server: { port: 1420, strictPort: true },
  build: { outDir: 'dist', target: 'es2022' },
});
