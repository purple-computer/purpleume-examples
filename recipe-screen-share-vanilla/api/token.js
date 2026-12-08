// POST /api/token {"room": "...", "name": "...", "passcode": "..."}: a connection
// token for one room. With the presenters' passcode the token also allows the
// screen; without it, the camera and the microphone only.
//
// On Vercel this file is a function. On your computer and on Render,
// server.mjs imports it and calls the same POST.
import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

import { AccessToken } from '@purpleume/server';

// Every room of this sample starts with this, so it cannot share a room with
// another app of the same project by accident.
export const ROOM_PREFIX = 'screen-';
// What each role may publish. Written out: a token without grants allows everything.
export const SOURCES = Object.freeze({
  presenter: ['camera', 'microphone', 'screen'],
  attendee: ['camera', 'microphone'],
});
// The presenters' passcode must be at least this long, or nobody may present.
export const PASSCODE_MIN = 12;

// Room names this page accepts: lowercase letters, digits and dashes.
export const ROOM_RE = /^[a-z0-9][a-z0-9-]{2,39}$/;
// Display names: 1 to 40 characters, no control characters.
export const NAME_MAX = 40;
// Requests per IP address per minute.
export const LIMIT = 10;
const WINDOW_MS = 60_000;

let tokens;
function accessToken() {
  const apiSecret = process.env.PURPLEUME_API_SECRET;
  if (!apiSecret) return null;
  // Tokens are signed locally, without a request to purpleUMe.
  return (tokens ??= new AccessToken({ apiSecret }));
}

// Counts requests per IP address. Kept in memory: on Vercel each instance
// counts for itself, so the limit is a brake, not a wall. A wrong passcode
// counts like any other request, which also slows down guessing.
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

/** True when `given` is the presenters' passcode. Compared in constant time. */
export function isPresenterPasscode(given) {
  const want = process.env.PRESENTER_PASSCODE ?? '';
  if ([...want].length < PASSCODE_MIN || typeof given !== 'string' || given === '') return false;
  const a = createHash('sha256').update(given).digest();
  const b = createHash('sha256').update(want).digest();
  return timingSafeEqual(a, b);
}

/** The checked room and name, or an error message. */
export function parse(body) {
  const room = typeof body?.room === 'string' ? body.room.trim().toLowerCase() : '';
  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  if (!ROOM_RE.test(room)) return { error: 'room: 3 to 40 lowercase letters, digits or dashes' };
  // eslint-disable-next-line no-control-regex
  if (!name || [...name].length > NAME_MAX || /[\u0000-\u001f\u007f]/.test(name)) {
    return { error: `name: 1 to ${NAME_MAX} characters` };
  }
  const passcode = typeof body.passcode === 'string' ? body.passcode : '';
  const seat = body.seat ?? undefined;
  return { room, name, passcode, seat };
}

// The SDK asks for a new token when it reconnects (getToken). It must come
// back as the same participant with the same role, so the first answer
// carries a "seat": the identity, the role and an HMAC of both with the room.
// Only this server can make one, so nobody can make themselves a presenter
// by editing it.
function seatMac(room, identity, role) {
  return createHmac('sha256', process.env.PURPLEUME_API_SECRET)
    .update([`${ROOM_PREFIX}seat`, room, identity, role].join('\n'))
    .digest('base64url');
}
export function seatFor(room, identity, role) {
  return `${identity}.${role}.${seatMac(room, identity, role)}`;
}
/** The identity and role in a seat made for this room, or null. */
export function seatOf(room, seat) {
  if (typeof seat !== 'string') return null;
  const [identity, role, mac, ...rest] = seat.split('.');
  if (rest.length || !/^guest-[0-9a-f-]{36}$/.test(identity ?? '') || !Object.hasOwn(SOURCES, role ?? '')) return null;
  const given = Buffer.from(mac ?? '');
  const want = Buffer.from(seatMac(room, identity, role));
  return given.length === want.length && timingSafeEqual(given, want) ? { identity, role } : null;
}

function json(body, status = 200) {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
}

export async function POST(request) {
  // Vercel and server.mjs both put the client's address first in X-Forwarded-For.
  const ip = (request.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || 'unknown';
  if (!allow(ip)) return json({ error: 'too many requests, slow down' }, 429);

  const tokenSigner = accessToken();
  if (!tokenSigner) {
    console.error('Set PURPLEUME_API_SECRET (see .env.example).');
    return json({ error: 'Set PURPLEUME_API_SECRET on the server' }, 500);
  }

  const input = parse(await request.json().catch(() => null));
  if (input.error) return json({ error: input.error }, 400);

  const room = `${ROOM_PREFIX}${input.room}`;
  let identity;
  let role;
  if (input.seat !== undefined) {
    const kept = seatOf(room, input.seat);
    if (!kept) return json({ error: 'seat: not for this room' }, 400);
    ({ identity, role } = kept);
  } else {
    // Who may present is decided here, never in the page: an attendee's token
    // does not allow the screen, so a page edited by hand cannot share either.
    // In your application, take the role from the signed-in user instead.
    if (input.passcode !== '' && !isPresenterPasscode(input.passcode)) {
      return json({ error: 'passcode: not the presenters\' passcode' }, 403);
    }
    identity = `guest-${randomUUID()}`;
    role = input.passcode !== '' ? 'presenter' : 'attendee';
  }
  const token = tokenSigner.mint({
    room,
    identity,
    name: input.name,
    ttl: 600, // seconds to join; people already in the call stay connected
    grants: { publish: true, subscribe: true, sources: [...SOURCES[role]], message: false },
  });
  return json({ token, role, seat: seatFor(room, identity, role) });
}
