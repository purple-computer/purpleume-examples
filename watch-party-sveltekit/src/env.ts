import { defineEnvVars } from '@sveltejs/kit/env';

// Server-only by default: these are imported from $app/env/private, which
// SvelteKit refuses to bundle into code that runs in the browser. They are
// read when the server starts, not at build time, so neither the build nor
// the image contains them. Optional here so that /healthz answers without
// them; the routes say what to set.
const optional = (value: string | undefined) => value || undefined;

export const variables = defineEnvVars({
  PURPLEUME_API_SECRET: { description: 'API key secret from https://dashboard.purpleume.com/ (pum_sk_...)', schema: optional },
  HOST_PASSCODE: { description: 'The passcode that lets someone start a party, 12 or more characters', schema: optional },
});
