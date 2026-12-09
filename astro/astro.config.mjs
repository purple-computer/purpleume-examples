// @ts-check
import node from '@astrojs/node';
import vercel from '@astrojs/vercel';
import { defineConfig, envField } from 'astro/config';

export default defineConfig({
  // Pages are static HTML unless they say `export const prerender = false`
  // (the token endpoint, the call page and /healthz). The adapter serves those:
  // Vercel functions when Vercel builds (it sets VERCEL=1), a Node server
  // (dist/server/entry.mjs) everywhere else, including the Dockerfile.
  adapter: process.env.VERCEL ? vercel() : node({ mode: 'standalone' }),
  env: {
    schema: {
      // Read from the environment when the server runs, never put in a client
      // bundle. Optional so the site still builds without it; the endpoint
      // answers 500 until it is set.
      PURPLEUME_API_SECRET: envField.string({ context: 'server', access: 'secret', optional: true }),
      // Behind a proxy that writes X-Forwarded-For (Render's does), its first
      // entry is the client; clientAddress would be the proxy.
      TRUST_PROXY: envField.boolean({ context: 'server', access: 'secret', default: false }),
    },
  },
  server: { port: Number(process.env.PORT || 4321) },
});
