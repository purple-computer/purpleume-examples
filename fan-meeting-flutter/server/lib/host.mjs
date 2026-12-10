// The sign-in of the talent and the staff: one passcode (HOST_PASSCODE) and a
// signed session the app sends as `Authorization: Bearer`. Replace it with
// your app's sign-in.
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

import { ConfigError } from './http.mjs';

const SESSION_SECONDS = 12 * 3600;

function passcode() {
  const p = process.env.HOST_PASSCODE;
  if (!p || p.length < 12) throw new ConfigError('Set HOST_PASSCODE to at least 12 characters (see .env.example).');
  return p;
}

const sign = (value) => createHmac('sha256', passcode()).update(`fan-meeting-flutter host\n${value}`).digest('base64url');

/** Compares digests, so the time taken says nothing about the passcode. */
function same(a, b) {
  return timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());
}

/** A session for a right passcode, or null. */
export function signIn(given, now = Date.now()) {
  if (typeof given !== 'string' || !same(given, passcode())) return null;
  const until = Math.floor(now / 1000) + SESSION_SECONDS;
  return `${until}.${sign(String(until))}`;
}

/** True for a valid session. Changing the passcode signs everyone out. */
export function isHostSession(value, now = Date.now()) {
  const m = typeof value === 'string' ? value.match(/^(\d+)\.([\w-]+)$/) : null;
  if (!m || Number(m[1]) * 1000 < now) return false;
  return same(m[2], sign(m[1]));
}
