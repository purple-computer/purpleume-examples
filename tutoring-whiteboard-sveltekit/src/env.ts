import { defineEnvVars } from '@sveltejs/kit/env';

// Server-only by default: these are imported from $app/env/private, which
// SvelteKit refuses to bundle into code that runs in the browser. Both are
// read when the server starts, not at build time, so neither the build nor
// the image contains them. Optional here so that /healthz answers without
// them; the API routes say what to set.
export const variables = defineEnvVars({
  PURPLEUME_API_SECRET: {
    description: 'API key secret from https://dashboard.purpleume.com/ (pum_sk_...)',
    schema: (value) => value || undefined,
  },
  TUTOR_PASSCODE: {
    description: 'The passcode that lets a tutor open a lesson (12 or more characters)',
    schema: (value) => value || undefined,
  },
});
