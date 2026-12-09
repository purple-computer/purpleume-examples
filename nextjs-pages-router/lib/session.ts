// A stand-in for your sign-in (NextAuth, iron-session or your own): one
// passcode, and a signed httpOnly cookie that holds the user's id and name.
// The cookie is signed with a key derived from the API key secret, so a user
// who edits it is signed out instead of becoming someone else.
import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';

import { apiSecret, NAME_MAX, roomPasscode } from './config';

export type User = { id: string; name: string };

export const COOKIE = 'pages-router-session';
const SESSION_SECONDS = 8 * 3600;

function mac(value: string): string {
  const key = createHmac('sha256', apiSecret()).update('nextjs-pages-router session v1').digest();
  return createHmac('sha256', key).update(value).digest('base64url');
}

/** Compares digests, so the time taken says nothing about either value. */
function same(a: string, b: string): boolean {
  return timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());
}

/** Checks the name and the passcode. Returns an error message, or null. */
export function checkSignIn(name: unknown, passcode: unknown): string | null {
  const n = typeof name === 'string' ? name.trim() : '';
  // eslint-disable-next-line no-control-regex
  if (!n || [...n].length > NAME_MAX || /[\u0000-\u001f\u007f]/.test(n)) return `name: 1 to ${NAME_MAX} characters`;
  if (typeof passcode !== 'string' || !same(passcode, roomPasscode())) return 'wrong passcode';
  return null;
}

/** The Set-Cookie header for a new session. The id is made here, once. */
export function sessionCookie(name: string, now = Date.now()): string {
  const until = Math.floor(now / 1000) + SESSION_SECONDS;
  const payload = Buffer.from(JSON.stringify({ id: `user-${randomUUID()}`, name: name.trim(), until })).toString('base64url');
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  return `${COOKIE}=${payload}.${mac(payload)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_SECONDS}${secure}`;
}

export const clearCookie = `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;

/** The user in a cookie value, or null when it is missing, forged or expired. */
export function userFromValue(value: string | undefined, now = Date.now()): User | null {
  const m = value?.match(/^([\w-]+)\.([\w-]+)$/);
  if (!m || !same(m[2], mac(m[1]))) return null;
  try {
    const s = JSON.parse(Buffer.from(m[1], 'base64url').toString('utf8'));
    if (typeof s?.id !== 'string' || typeof s?.name !== 'string' || typeof s?.until !== 'number') return null;
    if (s.until * 1000 < now) return null;
    return { id: s.id, name: s.name };
  } catch {
    return null;
  }
}

/** The signed-in user of a request (API route or getServerSideProps). */
export function getUser(req: Pick<IncomingMessage, 'headers'>): User | null {
  const value = (req.headers.cookie ?? '')
    .split(';')
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${COOKIE}=`))
    ?.slice(COOKIE.length + 1);
  return userFromValue(value);
}
