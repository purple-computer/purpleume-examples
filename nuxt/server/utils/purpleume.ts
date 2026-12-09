// Shared by the server routes. Server-side only: Nuxt auto-imports these into
// server code, never into the page.
import { AccessToken } from '@purpleume/server';

/**
 * The private runtime config (nuxt.config.ts), never sent to the page. Each
 * value also comes from the name the other examples use: PURPLEUME_API_SECRET
 * and PURPLEUME_WEBHOOK_SECRET.
 */
export function purpleumeSecrets() {
  const config = useRuntimeConfig();
  return {
    apiSecret: config.purpleumeApiSecret || process.env.PURPLEUME_API_SECRET || '',
    webhookSecret: config.purpleumeWebhookSecret || process.env.PURPLEUME_WEBHOOK_SECRET || '',
  };
}

let signer: { secret: string; tokens: AccessToken } | undefined;
/** Signs tokens locally, with a key derived from the secret: no request to purpleUMe. */
export function useAccessToken(secret: string): AccessToken {
  if (signer?.secret !== secret) signer = { secret, tokens: new AccessToken({ apiSecret: secret }) };
  return signer.tokens;
}
