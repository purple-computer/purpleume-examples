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
    .update(['tutoring-whiteboard-angular', kind, ...parts].join('\n'))
    .digest('base64url');
}

function same(a, b) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export const ROLES = ['tutor', 'student'];

// A lesson link: the room, the role and when it stops working, signed by this
// server. The tutor's link and the student's link differ only in the role.
export function linkFor(room, role, until) {
  const body = `${room}.${role}.${until}`;
  return `${body}.${mac('link', body)}`;
}
/** The lesson of a link made by this server and not expired, or null. */
export function lessonOf(link, now = Date.now()) {
  const m = typeof link === 'string' && /^(lesson-[0-9a-f]{12})\.(tutor|student)\.(\d{10})\.([\w-]{43})$/.exec(link);
  if (!m || Number(m[3]) * 1000 < now) return null;
  return same(m[4], mac('link', `${m[1]}.${m[2]}.${m[3]}`)) ? { room: m[1], role: m[2] } : null;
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
  if (dot < 0 || !/^(tutor|student)-[0-9a-f-]{36}$/.test(identity)) return null;
  return same(seat.slice(dot + 1), mac('seat', room, identity)) ? identity : null;
}

/** The passcode check of the stand-in sign-in. */
export function passcodeOk(given) {
  const want = process.env.TUTOR_PASSCODE ?? '';
  return want.length >= 12 && typeof given === 'string' && same(mac('pass', given), mac('pass', want));
}

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;
/** A display name, or null. */
export function cleanName(value) {
  const name = typeof value === 'string' ? value.trim() : '';
  return name && [...name].length <= 40 && !CONTROL.test(name) ? name : null;
}
