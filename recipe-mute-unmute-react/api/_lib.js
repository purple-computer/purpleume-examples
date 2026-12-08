// Helpers of api/token.js and api/mute.js. Vercel does not turn files whose
// name starts with "_" into functions.
import { createHmac, timingSafeEqual } from 'node:crypto';

// Room names this page accepts: lowercase letters, digits and dashes.
export const ROOM_RE = /^[a-z0-9][a-z0-9-]{2,63}$/;
export const ROLES = ['host', 'guest'];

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

// A "seat" is the identity and the role, with an HMAC of both and the room.
// Only this server can make one. The page sends it back to get a new token
// when the SDK reconnects, and to prove it is the host when it mutes someone.
function seatMac(room, identity, role) {
  return createHmac('sha256', process.env.PURPLEUME_API_SECRET)
    .update(['recipe-mute-unmute-react seat', room, identity, role].join('\n'))
    .digest('base64url');
}
export function seatFor(room, identity, role) {
  return `${identity}.${role}.${seatMac(room, identity, role)}`;
}
/** `{ identity, role }` of a seat made for this room, or null. */
export function readSeat(room, seat) {
  if (typeof seat !== 'string') return null;
  const parts = seat.split('.');
  if (parts.length !== 3) return null;
  const [identity, role, mac] = parts;
  if (!/^user-[0-9a-f-]{36}$/.test(identity) || !ROLES.includes(role)) return null;
  const given = Buffer.from(mac);
  const want = Buffer.from(seatMac(room, identity, role));
  return given.length === want.length && timingSafeEqual(given, want) ? { identity, role } : null;
}
