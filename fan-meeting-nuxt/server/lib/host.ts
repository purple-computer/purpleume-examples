// The sign-in of the talent and the staff: one passcode (HOST_PASSCODE) and a
// signed cookie. Replace it with your auth library (nuxt-auth-utils, for one).
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

export const HOST_COOKIE = 'fan-meeting-host';
export const SESSION_SECONDS = 12 * 3600;

const sign = (passcode: string, value: string) => createHmac('sha256', passcode).update(`fan-meeting host\n${value}`).digest('base64url');

/** Compares digests, so the time taken says nothing about the passcode. */
function same(a: string, b: string): boolean {
  return timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());
}

/** The cookie's value for a right passcode, or null. */
export function signIn(passcode: string, given: unknown, now = Date.now()): string | null {
  if (typeof given !== 'string' || !same(given, passcode)) return null;
  const until = Math.floor(now / 1000) + SESSION_SECONDS;
  return `${until}.${sign(passcode, String(until))}`;
}

/** True for a valid host cookie value. Changing the passcode signs the host out. */
export function isHostValue(passcode: string, value: string | undefined, now = Date.now()): boolean {
  const m = value?.match(/^(\d+)\.([\w-]+)$/);
  if (!m || Number(m[1]) * 1000 < now) return false;
  return same(m[2]!, sign(passcode, m[1]!));
}
