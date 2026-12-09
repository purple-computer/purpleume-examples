// A stand-in for your sign-in: who the visitor is, in signed, HTTP-only
// cookies. The browser can read nothing from them and change nothing in them.
// Replace them with your auth library's session; what matters is that the
// server, not the browser, decides the identity and the room.
import { createHmac, timingSafeEqual } from 'node:crypto';

import { apiSecret } from './purpleume';

const SESSION_SECONDS = 12 * 3600;

/** An HMAC with a key of this app's own, derived from the API key secret. */
export function mac(kind: string, value: string): string {
  return createHmac('sha256', apiSecret()).update(`parent-teacher-meetings ${kind}\n${value}`).digest('base64url');
}

export function same(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** The cookie's value: the session as base64url JSON with its expiry, and a MAC. */
export function seal(cookie: string, session: object, now = Date.now()): string {
  const data = Buffer.from(JSON.stringify({ ...session, exp: Math.floor(now / 1000) + SESSION_SECONDS })).toString('base64url');
  return `${data}.${mac(cookie, data)}`;
}

/** The session in a cookie's value, or null when it is missing, changed or expired. */
export function unseal<T extends object>(cookie: string, value: string | undefined, now = Date.now()): T | null {
  const m = value?.match(/^([\w-]+)\.([\w-]+)$/);
  if (!m || !same(m[2], mac(cookie, m[1]))) return null;
  const session = JSON.parse(Buffer.from(m[1], 'base64url').toString()) as T & { exp: number };
  return session.exp * 1000 > now ? session : null;
}

/** A Set-Cookie header; `null` clears the cookie. */
export function cookieHeader(cookie: string, session: object | null): string {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  const value = session ? seal(cookie, session) : '';
  return `${cookie}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${session ? SESSION_SECONDS : 0}${secure}`;
}

/** The session in the cookie `cookie` of a request, or null. */
export function sessionOf<T extends object>(request: Request, cookie: string): T | null {
  const value = (request.headers.get('cookie') ?? '')
    .split(';')
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${cookie}=`))
    ?.slice(cookie.length + 1);
  return unseal<T>(cookie, value);
}
