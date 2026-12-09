// Helpers of the functions in api/. Vercel does not turn files whose name starts with
// "_" into functions.
import { createHmac, timingSafeEqual } from 'node:crypto';

// Room names this page accepts: lowercase letters, digits and dashes.
export const ROOM_RE = /^[a-z0-9][a-z0-9-]{2,63}$/;

export function json(body, status = 200) {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
}

/** Vercel and server.mjs both put the client's address first in X-Forwarded-For. */
export function clientIp(request) {
  return (request.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || 'unknown';
}

// Requests per IP address per minute, counted in memory. On Vercel each
// instance counts for itself, so the limit is a brake, not a wall.
export const LIMIT = 20;
const WINDOW_MS = 60_000;
const hits = new Map();
export function allow(ip, now = Date.now()) {
  if (hits.size > 10_000) for (const [k, v] of hits) if (v.until <= now) hits.delete(k);
  const h = hits.get(ip);
  if (!h || h.until <= now) {
    hits.set(ip, { count: 1, until: now + WINDOW_MS });
    return true;
  }
  h.count++;
  return h.count <= LIMIT;
}

// The SDK asks for a new token when it reconnects (getToken). It must come
// back as the same participant, so the first answer carries a "seat": the
// identity and an HMAC of it with the room. Only this server can make one, so
// a page cannot take over somebody else's identity.
function seatMac(room, identity) {
  return createHmac('sha256', process.env.PURPLEUME_API_SECRET)
    .update(['online-proctoring seat', room, identity].join('\n'))
    .digest('base64url');
}
export function seatFor(room, identity) {
  return `${identity}.${seatMac(room, identity)}`;
}
/** The identity in a seat made for this room, or null. */
export function identityOf(room, seat) {
  if (typeof seat !== 'string') return null;
  const dot = seat.lastIndexOf('.');
  const identity = seat.slice(0, dot);
  if (dot < 0 || !IDENTITY_RE.test(identity)) return null;
  const given = Buffer.from(seat.slice(dot + 1));
  const want = Buffer.from(seatMac(room, identity));
  return given.length === want.length && timingSafeEqual(given, want) ? identity : null;
}

/** The identities this app gives out: the role, then a random id. */
export const IDENTITY_RE = /^(candidate|proctor)-[0-9a-f-]{36}$/;

/** True for a proctor's identity. Only this server mints `proctor-` identities. */
export function isProctor(identity) {
  return typeof identity === 'string' && identity.startsWith('proctor-');
}

/**
 * The proctor passcode check, a stand-in for your staff sign-in, in constant
 * time. Without PROCTOR_PASSCODE (12 or more characters), nobody is a proctor.
 */
export function passcodeOk(given) {
  const want = process.env.PROCTOR_PASSCODE ?? '';
  if (want.length < 12 || typeof given !== 'string') return false;
  const a = createHmac('sha256', 'online-proctoring passcode').update(given).digest();
  const b = createHmac('sha256', 'online-proctoring passcode').update(want).digest();
  return timingSafeEqual(a, b);
}

/** The exam's room from the request body, or an error message. */
export function examOf(body) {
  const exam = typeof body?.exam === 'string' ? body.exam.trim().toLowerCase() : '';
  return ROOM_RE.test(exam) ? { exam } : { error: 'exam: 3 to 64 lowercase letters, digits or dashes' };
}

// Attempts the proctor ended. The removal's ban lasts only while the token
// in hand is valid, and a seat can fetch a new one, so the token function
// refuses these. In memory, per instance: keep it on the attempt in your
// database instead.
const ended = new Set();
export function endAttempt(identity) {
  if (ended.size > 10_000) ended.clear();
  ended.add(identity);
}
export function attemptEnded(identity) {
  return ended.has(identity);
}
