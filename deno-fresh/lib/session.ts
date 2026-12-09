// A stand-in for your sign-in: a cookie that says who the visitor is and
// which room they signed in to, with an HMAC so the browser cannot change it.
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

export const COOKIE = 'session';
export const SESSION_SECONDS = 8 * 3600;
export const ROOM_RE = /^[A-Za-z0-9_.:-]{1,128}$/;

export type Session = { identity: string; name: string; room: string; exp: number };

// The HMAC key is derived from the API key secret, so this example needs no
// second secret; give your sessions their own secret in your application.
const keyOf = (apiSecret: string) => createHash('sha256').update(`deno-fresh session v1:${apiSecret}`).digest();
const mac = (apiSecret: string, body: string) => createHmac('sha256', keyOf(apiSecret)).update(body).digest('base64url');

export function sealSession(apiSecret: string, s: Session): string {
  const body = btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(s))))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${body}.${mac(apiSecret, body)}`;
}

export function openSession(apiSecret: string, value: string | undefined, now = Date.now()): Session | null {
  const [body, given, extra] = (value ?? '').split('.');
  if (!body || !given || extra !== undefined) return null;
  const expected = new TextEncoder().encode(mac(apiSecret, body));
  const got = new TextEncoder().encode(given);
  if (expected.length !== got.length || !timingSafeEqual(expected, got)) return null;
  try {
    const bytes = Uint8Array.from(atob(body.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
    const s = JSON.parse(new TextDecoder().decode(bytes)) as Session;
    return typeof s.exp === 'number' && s.exp * 1000 > now ? s : null;
  } catch {
    return null;
  }
}

/** Compares two strings in constant time, whatever their lengths. */
export function samePasscode(given: string, expected: string): boolean {
  const digest = (s: string) => createHash('sha256').update(s).digest();
  return timingSafeEqual(digest(given), digest(expected));
}
