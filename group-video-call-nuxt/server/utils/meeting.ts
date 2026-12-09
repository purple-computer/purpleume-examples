// Shared by the server routes. Server-side only: Nuxt auto-imports these into
// server code, never into the page.
import { AccessToken } from '@purpleume/server';
import type { H3Event } from 'h3';

import { COOKIE, SESSION_SECONDS, seal, unseal, type Attendee } from '../lib/session';

/** A setting is missing: answered as a 500 that says what to do. */
export class ConfigError extends Error {}

/**
 * The private runtime config (nuxt.config.ts), never sent to the page. Each
 * value also comes from the name the other examples use.
 */
export function apiSecret(): string {
  const secret = useRuntimeConfig().purpleumeApiSecret || process.env.PURPLEUME_API_SECRET || '';
  if (!secret) throw new ConfigError('Set PURPLEUME_API_SECRET (see .env.example).');
  return secret;
}

/** The passcode that creates meetings. It stands in for your sign-in. */
export function hostPasscode(): string {
  const passcode = useRuntimeConfig().hostPasscode || process.env.HOST_PASSCODE || '';
  if (passcode.length < 12) throw new ConfigError('Set HOST_PASSCODE to at least 12 characters (see .env.example).');
  return passcode;
}

let signer: { secret: string; tokens: AccessToken } | undefined;
/** Signs tokens locally, with a key derived from the secret: no request to purpleUMe. */
export function useAccessToken(): AccessToken {
  const secret = apiSecret();
  if (signer?.secret !== secret) signer = { secret, tokens: new AccessToken({ apiSecret: secret }) };
  return signer.tokens;
}

/** The attendee in the request's cookie, or null. */
export function attendeeOf(event: H3Event): Attendee | null {
  return unseal<Attendee>(apiSecret(), getCookie(event, COOKIE));
}

export function setAttendee(event: H3Event, attendee: Attendee): void {
  setCookie(event, COOKIE, seal(apiSecret(), attendee), {
    httpOnly: true,
    sameSite: 'lax',
    secure: !import.meta.dev,
    path: '/',
    maxAge: SESSION_SECONDS,
  });
}

/** An API route that answers JSON { error } for a missing setting, and is never cached. */
export function defineMeetingHandler<T>(run: (event: H3Event) => Promise<T> | T) {
  return defineEventHandler(async (event) => {
    setResponseHeader(event, 'cache-control', 'no-store');
    try {
      return await run(event);
    } catch (err) {
      if (err instanceof ConfigError) {
        console.error(err.message);
        setResponseStatus(event, 500);
        return { error: err.message };
      }
      throw err;
    }
  });
}

/** Sets the status of an { status, body } answer and returns the body. */
export function answer<B>(event: H3Event, a: { status: number; body: B }): B {
  setResponseStatus(event, a.status);
  return a.body;
}
