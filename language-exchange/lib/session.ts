// The visitor's session: a small JSON value in a signed, HttpOnly cookie. The
// key is derived from the API key secret, so nothing else needs configuring.
// Replace it with your own sign-in; what matters is that the token route
// reads who the visitor is from here, never from the request body.
import { createHmac, timingSafeEqual } from 'node:crypto';

import { ConfigError } from './errors';

export const COOKIE = 'language-exchange';
const SESSION_SECONDS = 12 * 3600;

function mac(value: string): string {
  const secret = process.env.PURPLEUME_API_SECRET;
  if (!secret) throw new ConfigError('Set PURPLEUME_API_SECRET (see .env.example).');
  return createHmac('sha256', secret).update(`language-exchange session\n${value}`).digest('base64url');
}

/** The cookie's value: "<base64url JSON>.<mac>", with an expiry inside. */
export function sessionValue<T extends object>(data: T, now = Date.now()): string {
  const body = Buffer.from(JSON.stringify({ ...data, exp: Math.floor(now / 1000) + SESSION_SECONDS })).toString('base64url');
  return `${body}.${mac(body)}`;
}

export function cookieHeader<T extends object>(data: T): string {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  return `${COOKIE}=${sessionValue(data)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_SECONDS}${secure}`;
}

/** The session in a cookie value, or null when it is missing, forged or expired. */
export function readValue<T>(value: string | undefined, now = Date.now()): T | null {
  const m = value?.match(/^([\w-]+)\.([\w-]+)$/);
  if (!m) return null;
  const given = Buffer.from(m[2]);
  const want = Buffer.from(mac(m[1]));
  if (given.length !== want.length || !timingSafeEqual(given, want)) return null;
  const data = JSON.parse(Buffer.from(m[1], 'base64url').toString()) as T & { exp: number };
  return data.exp * 1000 > now ? data : null;
}

/** The session of a request (route handlers), or null. */
export function sessionOf<T>(request: Request): T | null {
  const cookie = request.headers.get('cookie') ?? '';
  const value = cookie
    .split(';')
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${COOKIE}=`))
    ?.slice(COOKIE.length + 1);
  return readValue<T>(value);
}
