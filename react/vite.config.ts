import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  server: {
    // This computer only, like the token server.
    host: '127.0.0.1',
    port: Number(process.env.PORT || 5173),
    strictPort: true,
    // The page asks /token; Vite forwards it to server/token-server.mjs.
    proxy: { '/token': `http://127.0.0.1:${process.env.TOKEN_PORT || 3001}` },
  },
});
