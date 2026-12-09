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
    .update(['moderation-live-demo seat', room, identity].join('\n'))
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
export const IDENTITY_RE = /^(sender|viewer|clip)-[0-9a-f-]{36}$/;

/**
 * The demo passcode, in constant time. Every function asks for it: the page
 * changes the project's moderation settings. Without DEMO_PASSCODE (12 or
 * more characters), nothing is allowed.
 */
export function passcodeOk(given) {
  const want = process.env.DEMO_PASSCODE ?? '';
  if (want.length < 12 || typeof given !== 'string') return false;
  const a = createHmac('sha256', 'moderation-live-demo passcode').update(given).digest();
  const b = createHmac('sha256', 'moderation-live-demo passcode').update(want).digest();
  return timingSafeEqual(a, b);
}

/** The room from the request body, or an error message. */
export function roomOf(body) {
  const room = typeof body?.room === 'string' ? body.room.trim().toLowerCase() : '';
  return ROOM_RE.test(room) ? { room } : { error: 'room: 3 to 64 lowercase letters, digits or dashes' };
}

/**
 * The checks every function starts with: the request limit, the secret and
 * the passcode. A Response when the request stops here, else the body.
 */
export async function gate(request) {
  if (!allow(clientIp(request))) return { response: json({ error: 'too many requests, slow down' }, 429) };
  if (!process.env.PURPLEUME_API_SECRET) {
    console.error('Set PURPLEUME_API_SECRET (see .env.example).');
    return { response: json({ error: 'Set PURPLEUME_API_SECRET on the server' }, 500) };
  }
  const body = await request.json().catch(() => null);
  if (!passcodeOk(body?.passcode)) return { response: json({ error: 'wrong demo passcode' }, 403) };
  return { body };
}
