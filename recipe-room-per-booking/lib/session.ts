// A stand-in for your sign-in: "Sign in as" one of three demo users, kept in a
// signed cookie. Replace it with your auth library's session; what matters in
// this recipe is what the token route does with the user id.
import { createHmac, timingSafeEqual } from 'node:crypto';

import { ConfigError } from './errors';
import { USERS } from './users';

export { USERS };
export const COOKIE = 'room-per-booking-session';
const SESSION_SECONDS = 12 * 3600;

function mac(value: string): string {
  const secret = process.env.PURPLEUME_API_SECRET;
  if (!secret) throw new ConfigError('Set PURPLEUME_API_SECRET (see .env.example).');
  // A key of its own for cookies, derived from the API key secret.
  return createHmac('sha256', secret).update(`recipe-room-per-booking session\n${value}`).digest('base64url');
}

/** The cookie's value for a user: "<id>.<expiry>.<mac>". */
export function sessionValue(userId: string, now = Date.now()): string {
  const until = Math.floor(now / 1000) + SESSION_SECONDS;
  return `${userId}.${until}.${mac(`${userId}.${until}`)}`;
}

export function cookieHeader(userId: string): string {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  return `${COOKIE}=${sessionValue(userId)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_SECONDS}${secure}`;
}

export const clearCookieHeader = `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;

/** The signed-in user id from the cookie's value, or null. */
export function userFromValue(value: string | undefined, now = Date.now()): string | null {
  const m = value?.match(/^([a-z]+)\.(\d+)\.([\w-]+)$/);
  if (!m || !(m[1] in USERS) || Number(m[2]) * 1000 < now) return null;
  const given = Buffer.from(m[3]);
  const want = Buffer.from(mac(`${m[1]}.${m[2]}`));
  return given.length === want.length && timingSafeEqual(given, want) ? m[1] : null;
}

/** The signed-in user id of a request (route handlers), or null. */
export function userOf(request: Request): string | null {
  const cookie = request.headers.get('cookie') ?? '';
  const value = cookie
    .split(';')
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${COOKIE}=`))
    ?.slice(COOKIE.length + 1);
  return userFromValue(value);
}
