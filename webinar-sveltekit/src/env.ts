import { defineEnvVars } from '@sveltejs/kit/env';

// Server-only by default: these are imported from $app/env/private, which
// SvelteKit refuses to bundle into code that runs in the browser. They are
// read when the server starts, not at build time, so neither the build nor
// the image contains them. All optional here so that /healthz answers
// without them; the pages and routes say what to set.
const optional = (value: string | undefined) => value || undefined;

export const variables = defineEnvVars({
  PURPLEUME_API_SECRET: { description: 'API key secret from https://dashboard.purpleume.com/ (pum_sk_...)', schema: optional },
  PRESENTER_PASSCODE: { description: 'Whoever joins with this passcode (12 or more characters) presents', schema: optional },
  WEBINAR_ROOM: { description: 'The room of this webinar (default "webinar")', schema: optional },
  PURPLEUME_WEBHOOK_SECRET: { description: 'Signing secret of the purpleUMe webhook endpoint (whsec_...), for the attendance report', schema: optional },
  UPSTASH_REDIS_REST_URL: { description: 'Upstash Redis for the stage, the votes and the attendance: required on Vercel', schema: optional },
  UPSTASH_REDIS_REST_TOKEN: { description: 'Upstash Redis for the stage, the votes and the attendance: required on Vercel', schema: optional },
  // The names the Upstash integration on Vercel sets instead.
  KV_REST_API_URL: { description: 'Set by the Upstash integration on Vercel', schema: optional },
  KV_REST_API_TOKEN: { description: 'Set by the Upstash integration on Vercel', schema: optional },
  VERCEL: { description: 'Set by Vercel', schema: optional },
});
