// A stand-in for your sign-in: who the visitor is, in a signed cookie. The
// browser can read nothing from it and change nothing in it. Replace it with
// your auth library's session; what matters is that the server, not the
// browser, decides the identity and the room.
import { createHmac, timingSafeEqual } from 'node:crypto';

import { ConfigError } from './errors';

const SESSION_SECONDS = 12 * 3600;

function mac(value: string): string {
  const secret = process.env.PURPLEUME_API_SECRET;
  if (!secret) throw new ConfigError('Set PURPLEUME_API_SECRET (see .env.example).');
  // A key of its own for cookies, derived from the API key secret.
  return createHmac('sha256', secret).update(`${COOKIE} session\n${value}`).digest('base64url');
}

export const COOKIE = 'legal-consultation';

/** The cookie's value: the session as base64url JSON with its expiry, and a MAC. */
export function seal<T extends object>(session: T, now = Date.now()): string {
  const data = Buffer.from(JSON.stringify({ ...session, exp: Math.floor(now / 1000) + SESSION_SECONDS })).toString('base64url');
  return `${data}.${mac(data)}`;
}

/** The session in a cookie's value, or null when it is missing, changed or expired. */
export function unseal<T extends object>(value: string | undefined, now = Date.now()): T | null {
  const m = value?.match(/^([\w-]+)\.([\w-]+)$/);
  if (!m) return null;
  const given = Buffer.from(m[2]);
  const want = Buffer.from(mac(m[1]));
  if (given.length !== want.length || !timingSafeEqual(given, want)) return null;
  const session = JSON.parse(Buffer.from(m[1], 'base64url').toString()) as T & { exp: number };
  return session.exp * 1000 > now ? session : null;
}

export function cookieHeader<T extends object>(session: T): string {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  return `${COOKIE}=${seal(session)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_SECONDS}${secure}`;
}

export const clearCookieHeader = `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;

/** The session of a request (Route Handlers), or null. */
export function sessionOf<T extends object>(request: Request): T | null {
  const cookie = request.headers.get('cookie') ?? '';
  const value = cookie
    .split(';')
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${COOKIE}=`))
    ?.slice(COOKIE.length + 1);
  return unseal<T>(value);
}
