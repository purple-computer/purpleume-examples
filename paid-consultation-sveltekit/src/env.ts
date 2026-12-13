import { defineEnvVars } from '@sveltejs/kit/env';

// Server-only by default: these are imported from $app/env/private, which
// SvelteKit refuses to bundle into code that runs in the browser. They are
// read when the server starts, not at build time, so neither the build nor
// the image contains them. All optional here so that /healthz answers
// without them; the routes say what to set.
const optional = (value: string | undefined) => value || undefined;

export const variables = defineEnvVars({
  PURPLEUME_API_SECRET: { description: 'API key secret from https://dashboard.purpleume.com/ (pum_sk_...)', schema: optional },
  CONSULTANT_PASSCODE: { description: "The consultant's passcode, at least 12 characters", schema: optional },
  STRIPE_SECRET_KEY: { description: 'Stripe secret key (sk_test_... while you try this out)', schema: optional },
  STRIPE_API_BASE: { description: 'For tests only: the address of a stand-in for Stripe', schema: optional },
  STRIPE_WEBHOOK_SECRET: { description: 'Signing secret of the Stripe webhook endpoint (whsec_...)', schema: optional },
  CURRENCY: { description: 'The currency of the prices (default usd)', schema: optional },
  CRON_SECRET: { description: 'Vercel Cron sends it as a Bearer token; the cron route then refuses everyone else', schema: optional },
  UPSTASH_REDIS_REST_URL: { description: 'Upstash Redis for slots and bookings: required on Vercel', schema: optional },
  UPSTASH_REDIS_REST_TOKEN: { description: 'Upstash Redis for slots and bookings: required on Vercel', schema: optional },
  // The names the Upstash integration on Vercel sets instead.
  KV_REST_API_URL: { description: 'Set by the Upstash integration on Vercel', schema: optional },
  KV_REST_API_TOKEN: { description: 'Set by the Upstash integration on Vercel', schema: optional },
  VERCEL: { description: 'Set by Vercel', schema: optional },
});
