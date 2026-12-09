import { defineEnvVars } from '@sveltejs/kit/env';

// Server-only by default: these are imported from $app/env/private, which
// SvelteKit refuses to bundle into code that runs in the browser. All are read
// when the server starts, never at build time, so neither the build nor the
// image contains them, and all are optional here so that /healthz answers
// without them; the pages say what to set.
const optional = (value: string | undefined) => value || undefined;

export const variables = defineEnvVars({
  PURPLEUME_API_SECRET: { description: 'API key secret from https://dashboard.purpleume.com/ (pum_sk_...)', schema: optional },
  UPSTASH_REDIS_REST_URL: { description: 'Upstash Redis for the rooms and the roles (required on Vercel)', schema: optional },
  UPSTASH_REDIS_REST_TOKEN: { description: 'The token of that Upstash Redis database', schema: optional },
  // The names the Upstash integration on Vercel sets; either pair works.
  KV_REST_API_URL: { description: 'Upstash Redis URL as set by the Vercel integration', schema: optional },
  KV_REST_API_TOKEN: { description: 'Upstash Redis token as set by the Vercel integration', schema: optional },
});
