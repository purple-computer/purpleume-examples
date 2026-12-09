// The host's sign-in: one passcode (HOST_PASSCODE) and a signed cookie.
// Replace it with your auth library; guests need no account at all.
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

import { ConfigError } from './errors';

export const HOST_COOKIE = 'invite-links-host';
const SESSION_SECONDS = 12 * 3600;

function passcode(): string {
  const p = process.env.HOST_PASSCODE;
  if (!p || p.length < 12) throw new ConfigError('Set HOST_PASSCODE to at least 12 characters (see .env.example).');
  return p;
}

const sign = (value: string) => createHmac('sha256', passcode()).update(`invite-links host\n${value}`).digest('base64url');

/** Compares digests, so the time taken says nothing about the passcode. */
function same(a: string, b: string): boolean {
  return timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());
}

/** The Set-Cookie header for a right passcode, or null. */
export function signIn(given: string, now = Date.now()): string | null {
  if (!same(given, passcode())) return null;
  const until = Math.floor(now / 1000) + SESSION_SECONDS;
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  return `${HOST_COOKIE}=${until}.${sign(String(until))}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_SECONDS}${secure}`;
}

/** True for a valid host cookie value. Changing the passcode signs the host out. */
export function isHostValue(value: string | undefined, now = Date.now()): boolean {
  const m = value?.match(/^(\d+)\.([\w-]+)$/);
  if (!m || Number(m[1]) * 1000 < now) return false;
  return same(m[2], sign(m[1]));
}

export function isHost(request: Request): boolean {
  const value = (request.headers.get('cookie') ?? '')
    .split(';')
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${HOST_COOKIE}=`))
    ?.slice(HOST_COOKIE.length + 1);
  return isHostValue(value);
}
