// A stand-in for your sign-in: a member types a name (and the moderator
// passcode, for the moderator role) and gets a signed cookie with the
// identity the server picked. Replace it with your auth library's session;
// what matters is that the server decides the identity and the role.
import { randomBytes } from 'node:crypto';

import type { Role } from './channels';
import { ConfigError } from './errors';
import { mac, same } from './secret';

export const COOKIE = 'community-voice';
const SESSION_SECONDS = 12 * 3600;

export type Member = { identity: string; name: string; role: Role };

export function moderatorPasscodeOk(given: unknown): boolean {
  const want = process.env.MODERATOR_PASSCODE ?? '';
  if (want.length < 12) throw new ConfigError('Set MODERATOR_PASSCODE (12 or more characters, see .env.example).');
  return typeof given === 'string' && same(mac('pass', given), mac('pass', want));
}

export function memberValue(name: string, role: Role, now = Date.now()): string {
  const m: Member & { exp: number } = { identity: `m-${randomBytes(5).toString('hex')}`, name, role, exp: Math.floor(now / 1000) + SESSION_SECONDS };
  const data = Buffer.from(JSON.stringify(m)).toString('base64url');
  return `${data}.${mac('member', data)}`;
}

export function memberOf(value: string | undefined, now = Date.now()): Member | null {
  const m = value?.match(/^([\w-]+)\.([\w-]{43})$/);
  if (!m || !same(m[2], mac('member', m[1]))) return null;
  const s = JSON.parse(Buffer.from(m[1], 'base64url').toString()) as Member & { exp: number };
  return s.exp * 1000 >= now ? { identity: s.identity, name: s.name, role: s.role } : null;
}

export function cookieHeader(value: string): string {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  return `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_SECONDS}${secure}`;
}

export const clearCookieHeader = `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;

/** The member of a request (Route Handlers), or null. */
export function memberOfRequest(request: Request): Member | null {
  const value = (request.headers.get('cookie') ?? '')
    .split(';')
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${COOKIE}=`))
    ?.slice(COOKIE.length + 1);
  return memberOf(value);
}

/** A display name: trimmed, without control characters, at most 32 characters. */
export function cleanName(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[\p{Cc}\p{Cf}]/gu, '').trim().slice(0, 32);
}
