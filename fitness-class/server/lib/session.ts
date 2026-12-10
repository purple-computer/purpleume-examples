// A stand-in for your sign-in: who the app's user is, in a signed string the
// app keeps and sends back as `Authorization: Bearer <session>`. The app can
// read it but not change it: any change breaks the MAC. Replace it with your
// own auth's session; what matters is that the server, not the app, decides
// the class, the identity and the role.
import { createHmac, timingSafeEqual } from 'node:crypto';

import { ConfigError } from './errors.js';

/** A class lasts a few hours at most: the app joins again after that. */
const SESSION_SECONDS = 4 * 3600;

function mac(value: string): string {
  const secret = process.env.PURPLEUME_API_SECRET;
  if (!secret) throw new ConfigError('Set PURPLEUME_API_SECRET (see .env.example).');
  // A key of its own for sessions, derived from the API key secret.
  return createHmac('sha256', secret).update(`fitness-class session\n${value}`).digest('base64url');
}

/** The session as base64url JSON with its expiry, and a MAC. */
export function seal<T extends object>(session: T, now = Date.now()): string {
  const data = Buffer.from(JSON.stringify({ ...session, exp: Math.floor(now / 1000) + SESSION_SECONDS })).toString('base64url');
  return `${data}.${mac(data)}`;
}

/** The session in a sealed string, or null when it is missing, changed or expired. */
export function unseal<T extends object>(value: string | undefined, now = Date.now()): T | null {
  const m = value?.match(/^([\w-]+)\.([\w-]+)$/);
  if (!m) return null;
  const given = Buffer.from(m[2]);
  const want = Buffer.from(mac(m[1]));
  if (given.length !== want.length || !timingSafeEqual(given, want)) return null;
  const session = JSON.parse(Buffer.from(m[1], 'base64url').toString()) as T & { exp: number };
  return session.exp * 1000 > now ? session : null;
}
