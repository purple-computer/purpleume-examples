// Meeting links and the attendee cookie, without a database. Both are signed
// with keys derived from the API key secret, so only this server can make
// them and the browser can change nothing in them.
import { createHash, createHmac, randomInt, timingSafeEqual } from 'node:crypto';

// Letters and digits that are hard to mix up when read aloud.
const ALPHABET = 'abcdefghijkmnpqrstuvwxyz23456789';
const ID_RE = /^([a-km-np-z2-9]{10})-([0-9a-f]{12})$/;

/** How long the attendee cookie lasts. */
export const SESSION_SECONDS = 12 * 3600;

function tag(secret, random) {
  return createHmac('sha256', secret).update(`group-video-call-express meeting\n${random}`).digest('hex').slice(0, 12);
}

/** A new meeting id, like "k7mq2dxp4a-3f9c0a1b2c3d": a random part and a MAC of it. */
export function newMeetingId(secret) {
  let random = '';
  for (let i = 0; i < 10; i++) random += ALPHABET[randomInt(ALPHABET.length)];
  return `${random}-${tag(secret, random)}`;
}

/** The room of a meeting id this server made, or null for any other string. */
export function roomOf(secret, id) {
  const m = typeof id === 'string' ? id.match(ID_RE) : null;
  if (!m || tag(secret, m[1]) !== m[2]) return null;
  return `meet-${m[1]}`;
}

function mac(secret, data) {
  return createHmac('sha256', secret).update(`group-video-call-express session\n${data}`).digest('base64url');
}

/** The cookie's value: the attendee as base64url JSON with its expiry, and a MAC. */
export function seal(secret, attendee, now = Date.now()) {
  const data = Buffer.from(JSON.stringify({ ...attendee, exp: Math.floor(now / 1000) + SESSION_SECONDS })).toString('base64url');
  return `${data}.${mac(secret, data)}`;
}

/** The attendee in a cookie's value, or null when it is missing, changed or expired. */
export function unseal(secret, value, now = Date.now()) {
  const m = typeof value === 'string' ? value.match(/^([\w-]+)\.([\w-]+)$/) : null;
  if (!m) return null;
  const given = Buffer.from(m[2]);
  const want = Buffer.from(mac(secret, m[1]));
  if (given.length !== want.length || !timingSafeEqual(given, want)) return null;
  const attendee = JSON.parse(Buffer.from(m[1], 'base64url').toString());
  return attendee.exp * 1000 > now ? attendee : null;
}

/** Compares two passcodes in constant time. */
export function samePasscode(given, expected) {
  if (typeof given !== 'string') return false;
  const a = createHash('sha256').update(given).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

/** A display name: trimmed, without control characters, at most 40 characters. */
export function cleanName(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\p{Cc}\p{Cf}]/gu, '').trim().slice(0, 40);
}
