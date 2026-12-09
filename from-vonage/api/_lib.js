// Helpers of api/token.js. Vercel does not turn files whose name starts with
// "_" into functions.
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

// Rooms of this app: one per appointment, named after its id. Nothing is
// created ahead of time, as a Vonage session was.
export const ROOM_RE = /^appt-[A-Za-z0-9-]{1,40}$/;
export function roomForAppointment(id) {
  const s = String(id ?? '').trim();
  if (!/^[A-Za-z0-9-]{1,40}$/.test(s)) throw new Error('appointment: 1 to 40 letters, digits or dashes');
  return `appt-${s}`;
}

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
    .update(['from-vonage seat', room, identity].join('\n'))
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
  if (dot < 0 || !/^user-[0-9a-f-]{36}$/.test(identity)) return null;
  const given = Buffer.from(seat.slice(dot + 1));
  const want = Buffer.from(seatMac(room, identity));
  return given.length === want.length && timingSafeEqual(given, want) ? identity : null;
}

// The moderator's proof: what the moderator role in a Vonage token gave the client.
// Only this server can make one; /api/mute asks for it.
function moderatorMac(room, identity) {
  return createHmac('sha256', process.env.PURPLEUME_API_SECRET)
    .update(['from-vonage moderator', room, identity].join('\n'))
    .digest('base64url');
}
export function moderatorProofFor(room, identity) {
  return moderatorMac(room, identity);
}
export function isModerator(room, identity, proof) {
  if (typeof proof !== 'string' || typeof identity !== 'string') return false;
  const given = Buffer.from(proof);
  const want = Buffer.from(moderatorMac(room, identity));
  return given.length === want.length && timingSafeEqual(given, want);
}

/** Compares a passcode in constant time (both sides hashed to the same length). */
export function passcodeMatches(given, expected) {
  if (typeof given !== 'string' || !expected) return false;
  const a = createHash('sha256').update(given).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}
