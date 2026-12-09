// POST /api/token {"room": "...", "name": "...", "passcode": "..."}: a connection
// token for one voice room. Every token says maxResolution "audio": the room
// carries sound only and is billed at the audio rate. With the speakers'
// passcode the token allows the microphone; without it, listening only.
//
// On Vercel this file is a function. On your computer and on Render,
// server.mjs imports it and calls the same POST.
import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

import { AccessToken } from '@purpleume/server';

// Every room of this sample starts with this, so it cannot share a room with
// another app of the same project by accident.
export const ROOM_PREFIX = 'voice-';
// What each role may do. Written out: a token without grants allows everything.
// Speakers may publish the microphone and nothing else; listeners publish nothing.
export const GRANTS = Object.freeze({
  speaker: Object.freeze({ publish: true, subscribe: true, sources: Object.freeze(['microphone']), message: false }),
  listener: Object.freeze({ publish: false, subscribe: true, sources: Object.freeze([]), message: false }),
});
// The room's class. In an "audio" room the server refuses camera and screen
// video, whatever the page tries, and the minutes are billed as audio.
// Every token of a room must carry the same value: the first participant fixes it.
export const MAX_RESOLUTION = 'audio';
// The speakers' passcode must be at least this long, or nobody may speak.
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

/** True when `given` is the speakers' passcode. Compared in constant time. */
export function isSpeakerPasscode(given) {
  const want = process.env.SPEAKER_PASSCODE ?? '';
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
// Only this server can make one, so nobody can make themselves a speaker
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
  if (rest.length || !/^guest-[0-9a-f-]{36}$/.test(identity ?? '') || !Object.hasOwn(GRANTS, role ?? '')) return null;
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

  // purpleume:excerpt start
  const room = `${ROOM_PREFIX}${input.room}`;
  let identity;
  let role;
  if (input.seat !== undefined) {
    const kept = seatOf(room, input.seat);
    if (!kept) return json({ error: 'seat: not for this room' }, 400);
    ({ identity, role } = kept);
  } else {
    // Who may speak is decided here, never in the page: a listener's token
    // does not allow publishing, so a page edited by hand cannot speak either.
    // In your application, take the role from the signed-in user instead.
    if (input.passcode !== '' && !isSpeakerPasscode(input.passcode)) {
      return json({ error: 'passcode: not the speakers\' passcode' }, 403);
    }
    identity = `guest-${randomUUID()}`;
    role = input.passcode !== '' ? 'speaker' : 'listener';
  }
  const token = tokenSigner.mint({
    room,
    identity,
    name: input.name,
    ttl: 600, // seconds to join; people already in the call stay connected
    grants: { ...GRANTS[role], sources: [...GRANTS[role].sources] },
    maxResolution: MAX_RESOLUTION,
  });
  // purpleume:excerpt end
  return json({ token, role, seat: seatFor(room, identity, role) });
}
