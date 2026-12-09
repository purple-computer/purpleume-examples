import { defineEnvVars } from '@sveltejs/kit/env';

// Server-only by default: these are imported from $app/env/private, which
// SvelteKit refuses to bundle into code that runs in the browser. They are
// read when the server starts, not at build time, so the image and the build
// never contain them. Optional here so that /healthz answers without them;
// the routes say what to set.
const optional = (value: string | undefined) => value || undefined;

export const variables = defineEnvVars({
  PURPLEUME_API_SECRET: { description: 'API key secret from https://dashboard.purpleume.com/ (pum_sk_...)', schema: optional },
  HOST_PASSCODE: { description: 'The passcode the host signs in with at /host, at least 12 characters', schema: optional },
  ROOM_NAME: { description: 'The room everyone joins (live-stage when unset)', schema: optional },
  UPSTASH_REDIS_REST_URL: { description: 'Upstash Redis for the stage (required on Vercel)', schema: optional },
  UPSTASH_REDIS_REST_TOKEN: { description: 'Upstash Redis for the stage (required on Vercel)', schema: optional },
  // The Upstash integration on Vercel sets these instead.
  KV_REST_API_URL: { description: 'Set by the Upstash integration on Vercel', schema: optional },
  KV_REST_API_TOKEN: { description: 'Set by the Upstash integration on Vercel', schema: optional },
});
