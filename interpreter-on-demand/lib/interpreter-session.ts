// The interpreters' sign-in: one passcode (INTERPRETER_PASSCODE) and a name,
// kept in a signed cookie with a random id. Replace it with your own accounts;
// the id is the interpreter's key in the store and part of their identity.
import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

import { ConfigError } from './errors';
import { cleanText, cookie } from './http';

export const SESSION_COOKIE = 'interpreter-session';
const SESSION_SECONDS = 12 * 3600;

export type Person = { id: string; name: string };

function passcode(): string {
  const p = process.env.INTERPRETER_PASSCODE;
  if (!p || p.length < 12) throw new ConfigError('Set INTERPRETER_PASSCODE to at least 12 characters (see .env.example).');
  return p;
}

const sign = (value: string) => createHmac('sha256', passcode()).update(`interpreter session\n${value}`).digest('base64url');

/** Compares digests, so the time taken says nothing about the passcode. */
function same(a: string, b: string): boolean {
  return timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());
}

/** The Set-Cookie header for a right passcode and a name, or an error. */
export function signIn(given: unknown, rawName: unknown, now = Date.now()): { cookie: string } | { error: string; status: number } {
  if (typeof given !== 'string' || !same(given, passcode())) return { error: 'wrong passcode', status: 403 };
  const name = cleanText(rawName, 30);
  if (!name) return { error: 'type your name', status: 400 };
  const until = Math.floor(now / 1000) + SESSION_SECONDS;
  const value = `${until}.i-${randomUUID().slice(0, 12)}.${Buffer.from(name).toString('base64url')}`;
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  return { cookie: `${SESSION_COOKIE}=${value}.${sign(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_SECONDS}${secure}` };
}

/** The signed-in person of a cookie value, or null. Changing the passcode signs everyone out. */
export function personOf(value: string | undefined, now = Date.now()): Person | null {
  const m = value?.match(/^(\d+)\.(i-[0-9a-f-]{12})\.([\w-]+)\.([\w-]+)$/);
  if (!m || Number(m[1]) * 1000 < now) return null;
  if (!same(m[4], sign(`${m[1]}.${m[2]}.${m[3]}`))) return null;
  return { id: m[2], name: Buffer.from(m[3], 'base64url').toString() };
}

export const person = (request: Request) => personOf(cookie(request, SESSION_COOKIE));
