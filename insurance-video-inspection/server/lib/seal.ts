// Signed strings instead of a database. The agent's session, a buyer's
// session and the tour itself are JSON with an expiry and a MAC, made with a
// key derived from the API key secret. The app and the browser keep them and
// send them back; any change breaks the MAC. Replace the sessions with your
// own sign-in and the tours with your bookings: what matters is that the
// server, not the app, decides who joins which room.
import { createHmac, timingSafeEqual } from 'node:crypto';

import { ConfigError } from './errors.js';

export function apiSecret(): string {
  const secret = process.env.PURPLEUME_API_SECRET;
  if (!secret) throw new ConfigError('Set PURPLEUME_API_SECRET (see .env.example).');
  return secret;
}

function mac(kind: string, value: string): string {
  return createHmac('sha256', apiSecret()).update(`insurance-video-inspection ${kind}\n${value}`).digest('base64url');
}

/** `value` as base64url JSON with an expiry, and a MAC for this kind. */
export function seal<T extends object>(kind: string, value: T, seconds: number, now = Date.now()): string {
  const data = Buffer.from(JSON.stringify({ ...value, exp: Math.floor(now / 1000) + seconds })).toString('base64url');
  return `${data}.${mac(kind, data)}`;
}

/** The value in a sealed string of this kind, or null when it is missing, changed or expired. */
export function unseal<T extends object>(kind: string, sealed: unknown, now = Date.now()): T | null {
  const m = typeof sealed === 'string' ? /^([\w-]{1,2048})\.([\w-]{43})$/.exec(sealed) : null;
  if (!m) return null;
  const given = Buffer.from(m[2]);
  const want = Buffer.from(mac(kind, m[1]));
  if (given.length !== want.length || !timingSafeEqual(given, want)) return null;
  const value = JSON.parse(Buffer.from(m[1], 'base64url').toString()) as T & { exp: number };
  return value.exp * 1000 > now ? value : null;
}
