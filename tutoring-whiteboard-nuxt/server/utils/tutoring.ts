// Shared by the server routes. Server-side only: Nuxt auto-imports these into
// server code, never into the page.
import { AccessToken } from '@purpleume/server';
import type { H3Event } from 'h3';

import { allow, type Answer } from '../lib/lessons';

/**
 * The private runtime config (nuxt.config.ts), never sent to the page. Each
 * value also comes from the name the other examples use: PURPLEUME_API_SECRET
 * and TUTOR_PASSCODE.
 */
export function tutoringSettings() {
  const config = useRuntimeConfig();
  return {
    apiSecret: config.purpleumeApiSecret || process.env.PURPLEUME_API_SECRET || '',
    tutorPasscode: config.tutorPasscode || process.env.TUTOR_PASSCODE || '',
  };
}

let signer: { secret: string; tokens: AccessToken } | undefined;
/** Signs tokens locally, with a key derived from the secret: no request to purpleUMe. */
export function useAccessToken(secret: string): AccessToken {
  if (signer?.secret !== secret) signer = { secret, tokens: new AccessToken({ apiSecret: secret }) };
  return signer.tokens;
}

/**
 * A POST route that is never cached, counts requests per IP address, needs
 * the API key secret, and answers what `run` decides for the JSON body.
 */
export function defineLessonHandler(run: (body: unknown, secret: string) => Answer) {
  return defineEventHandler(async (event: H3Event) => {
    setResponseHeader(event, 'cache-control', 'no-store');
    // getRequestIP with xForwardedFor: the platform's proxy (Vercel, Render)
    // puts the client first. Run the Node server directly on the internet and
    // a client could write that header itself.
    if (!allow(getRequestIP(event, { xForwardedFor: true }) ?? 'unknown')) {
      setResponseStatus(event, 429);
      return { error: 'too many requests, slow down' };
    }
    const { apiSecret } = tutoringSettings();
    if (!apiSecret) {
      console.error('Set PURPLEUME_API_SECRET (see .env.example).');
      setResponseStatus(event, 500);
      return { error: 'Set PURPLEUME_API_SECRET on the server' };
    }
    const answer = run(await readBody(event).catch(() => null), apiSecret);
    setResponseStatus(event, answer.status);
    return answer.body;
  });
}
