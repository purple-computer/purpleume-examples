import { defineEnvVars } from '@sveltejs/kit/env';

// Server-only by default: these are imported from $app/env/private, which
// SvelteKit refuses to bundle into code that runs in the browser.
export const variables = defineEnvVars({
  PURPLEUME_API_SECRET: {
    description: 'API key secret from https://dashboard.purpleume.com/ (pum_sk_...)',
    // Read when the server starts, not at build time, so the image and the
    // build never contain it. Optional here so that /healthz answers without
    // it; /api/token says what to set.
    schema: (value) => value || undefined,
  },
});
