// Shared by the server routes. Server-side only: Nuxt auto-imports these into
// server code, never into the page.
import { AccessToken } from '@purpleume/server';
import type { H3Event } from 'h3';

import { allow, type Answer } from '../lib/party';

/**
 * The private runtime config (nuxt.config.ts), never sent to the page. Each
 * value also comes from the name the other examples use: PURPLEUME_API_SECRET
 * and HOST_PASSCODE.
 */
export function partySettings() {
  const config = useRuntimeConfig();
  return {
    apiSecret: config.purpleumeApiSecret || process.env.PURPLEUME_API_SECRET || '',
    hostPasscode: config.hostPasscode || process.env.HOST_PASSCODE || '',
  };
}

let signer: { secret: string; tokens: AccessToken } | undefined;
/** Signs tokens locally, with a key derived from the secret: no request to purpleUMe. */
export function useAccessToken(secret: string): AccessToken {
  if (signer?.secret !== secret) signer = { secret, tokens: new AccessToken({ apiSecret: secret }) };
  return signer.tokens;
}

/**
 * Defines a route that limits requests per address, needs the API key secret,
 * and answers what `run` decided. Never cached.
 */
export function definePartyHandler<T>(run: (event: H3Event, body: unknown, apiSecret: string) => Answer<T>) {
  return defineEventHandler(async (event) => {
    setResponseHeader(event, 'cache-control', 'no-store');
    // getRequestIP with xForwardedFor: the platform's proxy (Vercel, Render)
    // puts the client first. Run the Node server directly on the internet and
    // a client could write that header itself.
    if (!allow(getRequestIP(event, { xForwardedFor: true }) ?? 'unknown')) {
      setResponseStatus(event, 429);
      return { error: 'too many requests, slow down' };
    }
    const { apiSecret } = partySettings();
    if (!apiSecret) {
      console.error('Set PURPLEUME_API_SECRET (see .env.example).');
      setResponseStatus(event, 500);
      return { error: 'Set PURPLEUME_API_SECRET on the server' };
    }
    const body = await readBody(event).catch(() => null);
    const answer = run(event, body, apiSecret);
    setResponseStatus(event, answer.status);
    return answer.body;
  });
}
