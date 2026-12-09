import { defineEnvVars } from '@sveltejs/kit/env';

// Server-only by default: these are imported from $app/env/private, which
// SvelteKit refuses to bundle into code that runs in the browser. All are read
// when the server starts, not at build time, so the image and the build never
// contain them. Optional here so that /healthz answers without them; the
// pages and the endpoints say what to set.
const optional = (value: string | undefined) => value || undefined;

export const variables = defineEnvVars({
  PURPLEUME_API_SECRET: {
    description: 'API key secret from https://dashboard.purpleume.com/ (pum_sk_...)',
    schema: optional,
  },
  HOST_PASSCODE: {
    description: 'Whoever joins with this passcode hosts the show; at least 12 characters',
    schema: optional,
  },
  SHOW_ROOM: {
    description: 'The room of the show',
    schema: (value) => value || 'live-shop',
  },
  CURRENCY: {
    description: 'The currency of the prices in src/lib/products.ts',
    schema: (value) => (value || 'usd').toLowerCase(),
  },
  UPSTASH_REDIS_REST_URL: { description: 'Upstash Redis for the card on screen, the stock and the orders', schema: optional },
  UPSTASH_REDIS_REST_TOKEN: { description: 'The token of that database', schema: optional },
  // The names the Upstash integration on Vercel sets; either pair works.
  KV_REST_API_URL: { description: 'Set by the Upstash integration on Vercel', schema: optional },
  KV_REST_API_TOKEN: { description: 'Set by the Upstash integration on Vercel', schema: optional },
});
