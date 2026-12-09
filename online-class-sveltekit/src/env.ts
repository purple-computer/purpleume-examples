import { defineEnvVars } from '@sveltejs/kit/env';

// Server-only by default: these are imported from $app/env/private, which
// SvelteKit refuses to bundle into code that runs in the browser. All are
// read when the server starts, not at build time, so the image and the build
// never contain them. Optional here so that /healthz answers without them;
// the forms and the API routes say what to set.
const optional = (value: string | undefined) => value || undefined;

export const variables = defineEnvVars({
  PURPLEUME_API_SECRET: {
    description: 'API key secret from https://dashboard.purpleume.com/ (pum_sk_...)',
    schema: optional,
  },
  TEACHER_PASSCODE: {
    description: 'The passcode the teacher types to start a class, at least 8 characters',
    schema: optional,
  },
  UPSTASH_REDIS_REST_URL: { description: 'Upstash Redis for the classes (required on Vercel)', schema: optional },
  UPSTASH_REDIS_REST_TOKEN: { description: 'Upstash Redis for the classes (required on Vercel)', schema: optional },
  // The names the Upstash integration on Vercel sets instead.
  KV_REST_API_URL: { description: 'Set by the Upstash integration on Vercel', schema: optional },
  KV_REST_API_TOKEN: { description: 'Set by the Upstash integration on Vercel', schema: optional },
});
