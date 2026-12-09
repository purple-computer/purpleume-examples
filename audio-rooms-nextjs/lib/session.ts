// Two signed cookies. The host's, from HOST_PASSCODE: a stand-in for your
// sign-in. A listener's, made when they enter a name: it holds the identity
// the server picked, so the browser never chooses one.
import { randomBytes } from 'node:crypto';

import { ConfigError } from './errors';
import { mac, same } from './secret';

export const HOST_COOKIE = 'audio-rooms-host';
export const LISTENER_COOKIE = 'audio-rooms-listener';
/** The host's identity in every talk. */
export const HOST = 'host';
const SESSION_SECONDS = 12 * 3600;

export function passcodeOk(given: unknown): boolean {
  const want = process.env.HOST_PASSCODE ?? '';
  if (want.length < 12) throw new ConfigError('Set HOST_PASSCODE (12 or more characters, see .env.example).');
  return typeof given === 'string' && same(mac('pass', given), mac('pass', want));
}

export function hostValue(now = Date.now()): string {
  const until = Math.floor(now / 1000) + SESSION_SECONDS;
  return `host.${until}.${mac('host', String(until))}`;
}

export function isHostValue(value: string | undefined, now = Date.now()): boolean {
  const m = value?.match(/^host\.(\d+)\.([\w-]{43})$/);
  return Boolean(m && Number(m[1]) * 1000 >= now && same(m[2], mac('host', m[1])));
}

export type Listener = { identity: string; name: string };

export function listenerValue(name: string, now = Date.now()): string {
  const s = { identity: `l-${randomBytes(5).toString('hex')}`, name, exp: Math.floor(now / 1000) + SESSION_SECONDS };
  const data = Buffer.from(JSON.stringify(s)).toString('base64url');
  return `${data}.${mac('listener', data)}`;
}

export function listenerOf(value: string | undefined, now = Date.now()): Listener | null {
  const m = value?.match(/^([\w-]+)\.([\w-]{43})$/);
  if (!m || !same(m[2], mac('listener', m[1]))) return null;
  const s = JSON.parse(Buffer.from(m[1], 'base64url').toString()) as Listener & { exp: number };
  return s.exp * 1000 >= now ? { identity: s.identity, name: s.name } : null;
}

export function cookieHeader(name: string, value: string): string {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  return `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_SECONDS}${secure}`;
}

export function cookieOf(request: Request, name: string): string | undefined {
  return (request.headers.get('cookie') ?? '')
    .split(';')
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${name}=`))
    ?.slice(name.length + 1);
}

/** A display name: trimmed, without control characters, at most 40 characters. */
export function cleanName(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[\p{Cc}\p{Cf}]/gu, '').trim().slice(0, 40);
}
