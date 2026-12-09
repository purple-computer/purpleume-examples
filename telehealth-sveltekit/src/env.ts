import { defineEnvVars } from '@sveltejs/kit/env';

// Server-only by default: these are imported from $app/env/private, which
// SvelteKit refuses to bundle into code that runs in the browser. They are
// read when the server starts, not at build time, so neither the build nor
// the image contains them. All optional here so that /healthz answers
// without them; the pages and routes say what to set.
const optional = (value: string | undefined) => value || undefined;

export const variables = defineEnvVars({
  PURPLEUME_API_SECRET: { description: 'API key secret from https://dashboard.purpleume.com/ (pum_sk_...)', schema: optional },
  CLINICIAN_PASSCODE: { description: 'The passcode of the clinic pages, at least 12 characters', schema: optional },
  PURPLEUME_WEBHOOK_SECRET: { description: 'Signing secret of a webhook endpoint (whsec_...), optional', schema: optional },
  UPSTASH_REDIS_REST_URL: { description: 'Upstash Redis for the visits: required on Vercel', schema: optional },
  UPSTASH_REDIS_REST_TOKEN: { description: 'Upstash Redis for the visits: required on Vercel', schema: optional },
  // The names the Upstash integration on Vercel sets instead.
  KV_REST_API_URL: { description: 'Set by the Upstash integration on Vercel', schema: optional },
  KV_REST_API_TOKEN: { description: 'Set by the Upstash integration on Vercel', schema: optional },
  VERCEL: { description: 'Set by Vercel', schema: optional },
});
