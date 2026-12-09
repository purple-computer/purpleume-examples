// A stand-in for your sign-in: interviewers type their name and the shared
// INTERVIEWER_PASSCODE, and get a signed cookie. Replace it with your auth
// library's session; what matters is that only panel members reach the
// interviewer routes, and that their identity comes from the server.
import { randomUUID } from 'node:crypto';

import { ConfigError } from './errors';
import { mac, same } from './secret';

export const COOKIE = 'job-interview-session';
const SESSION_SECONDS = 12 * 3600;

export interface Interviewer {
  /** The participant identity in every interview room: interviewer-<uuid>. */
  id: string;
  name: string;
}

export function passcodeOk(given: unknown): boolean {
  const want = process.env.INTERVIEWER_PASSCODE ?? '';
  if (want.length < 12) throw new ConfigError('Set INTERVIEWER_PASSCODE (12 or more characters, see .env.example).');
  return typeof given === 'string' && same(mac('pass', given), mac('pass', want));
}

export function sessionValue(name: string, now = Date.now()): string {
  const id = `interviewer-${randomUUID()}`;
  const until = Math.floor(now / 1000) + SESSION_SECONDS;
  const body = `${id}.${Buffer.from(name).toString('base64url')}.${until}`;
  return `${body}.${mac('session', body)}`;
}

export function cookieHeader(value: string): string {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  return `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_SECONDS}${secure}`;
}
export const clearCookieHeader = `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;

export function interviewerFromValue(value: string | undefined, now = Date.now()): Interviewer | null {
  const m = value?.match(/^(interviewer-[0-9a-f-]{36})\.([\w-]+)\.(\d+)\.([\w-]{43})$/);
  if (!m || Number(m[3]) * 1000 < now) return null;
  if (!same(m[4], mac('session', `${m[1]}.${m[2]}.${m[3]}`))) return null;
  return { id: m[1], name: Buffer.from(m[2], 'base64url').toString() };
}

export function cookieValue(cookieHeaderValue: string | null | undefined): string | undefined {
  return (cookieHeaderValue ?? '')
    .split(';')
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${COOKIE}=`))
    ?.slice(COOKIE.length + 1);
}

/** The signed-in interviewer of a request, or null. */
export function interviewerOf(request: Request): Interviewer | null {
  return interviewerFromValue(cookieValue(request.headers.get('cookie')));
}
