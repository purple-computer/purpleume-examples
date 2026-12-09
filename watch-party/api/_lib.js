// Helpers of the functions in api/. Vercel does not turn files whose name
// starts with "_" into functions.
import { createHmac, timingSafeEqual } from 'node:crypto';

export function json(body, status = 200) {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
}

/** Vercel and server.mjs both put the client's address first in X-Forwarded-For. */
export function clientIp(request) {
  return (request.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || 'unknown';
}

// Requests per IP address per minute, counted in memory. On Vercel each
// instance counts for itself, so the limit is a brake, not a wall.
export const LIMIT = 30;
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

/** An HMAC with a key of this app's own, derived from the API key secret. */
function mac(kind, ...parts) {
  return createHmac('sha256', process.env.PURPLEUME_API_SECRET)
    .update(['watch-party', kind, ...parts].join('\n'))
    .digest('base64url');
}

function same(a, b) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

// The invite of a party: its room and its video, signed by this server. The
// party needs no database: whoever holds the invite may join that room only.
export function inviteFor(room, video) {
  const body = Buffer.from(JSON.stringify({ r: room, v: video })).toString('base64url');
  return `${body}.${mac('invite', body)}`;
}
/** The party of an invite made by this server, or null. */
export function partyOf(invite) {
  if (typeof invite !== 'string' || invite.length > 4096) return null;
  const [body, given, extra] = invite.split('.');
  if (!body || !given || extra !== undefined || !same(given, mac('invite', body))) return null;
  try {
    const { r, v } = JSON.parse(Buffer.from(body, 'base64url').toString());
    return typeof r === 'string' && typeof v === 'string' ? { room: r, video: v } : null;
  } catch {
    return null;
  }
}

// The SDK asks for a new token when it reconnects (getToken). It must come
// back as the same participant, so the first answer carries a "seat": the
// identity and an HMAC of it with the room. Only this server can make one.
export function seatFor(room, identity) {
  return `${identity}.${mac('seat', room, identity)}`;
}
/** The identity in a seat made for this room, or null. */
export function identityOf(room, seat) {
  if (typeof seat !== 'string') return null;
  const dot = seat.lastIndexOf('.');
  const identity = seat.slice(0, dot);
  if (dot < 0 || !/^guest-[0-9a-f-]{36}$/.test(identity)) return null;
  return same(seat.slice(dot + 1), mac('seat', room, identity)) ? identity : null;
}

/** The passcode check of the stand-in sign-in, in constant time. */
export function passcodeOk(given) {
  const want = process.env.HOST_PASSCODE ?? '';
  return want.length >= 12 && typeof given === 'string' && same(mac('pass', given), mac('pass', want));
}

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;
export const NAME_MAX = 40;
/** A display name, or null. */
export function cleanName(value) {
  const name = typeof value === 'string' ? value.trim() : '';
  return name && [...name].length <= NAME_MAX && !CONTROL.test(name) ? name : null;
}
