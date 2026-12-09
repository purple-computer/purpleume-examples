// A stand-in for your sign-in: a cookie that says who the visitor is and
// which room they signed in to, with an HMAC so the browser cannot change it.
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

export const COOKIE = 'session';
export const SESSION_SECONDS = 8 * 3600;

export type Session = { identity: string; name: string; room: string; exp: number };

const mac = (key: string, body: string) => createHmac('sha256', key).update(body).digest('base64url');

export function sealSession(key: string, s: Session): string {
  const body = Buffer.from(JSON.stringify(s)).toString('base64url');
  return `${body}.${mac(key, body)}`;
}

export function openSession(key: string, value: string | null | undefined, now = Date.now()): Session | null {
  const [body, given, extra] = (value ?? '').split('.');
  if (!body || !given || extra !== undefined) return null;
  const expected = Buffer.from(mac(key, body));
  if (expected.length !== Buffer.byteLength(given) || !timingSafeEqual(expected, Buffer.from(given))) return null;
  try {
    const s = JSON.parse(Buffer.from(body, 'base64url').toString()) as Session;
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
