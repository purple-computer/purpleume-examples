// POST /api/token {"room": "...", "name": "...", "passcode"?: "..."}: a
// connection token for one room. With the host passcode, the identity starts
// with "host-" and the token may send room messages, which is how a host
// moves the spotlight for everyone. Other tokens can receive messages only.
//
// On Vercel this file is a function. On your computer and on Render,
// server.mjs imports it and calls the same POST.
import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

import { AccessToken } from '@purpleume/server';

// Every room of this sample starts with this, so it cannot share a room with
// another app of the same project by accident.
export const ROOM_PREFIX = 'spotlight-';
// Room names this page accepts: lowercase letters, digits and dashes.
export const ROOM_RE = /^[a-z0-9][a-z0-9-]{2,39}$/;
// Display names: 1 to 40 characters, no control characters.
export const NAME_MAX = 40;
// Requests per IP address per minute.
export const LIMIT = 10;
const WINDOW_MS = 60_000;

/** What a token allows. Written out: a token without grants allows everything. */
export function grantsFor(identity) {
  return {
    publish: true,
    subscribe: true,
    sources: ['camera', 'microphone', 'screen'],
    // Only hosts send the spotlight message; everyone receives it.
    message: identity.startsWith('host-'),
  };
}

let tokens;
function accessToken() {
  const apiSecret = process.env.PURPLEUME_API_SECRET;
  if (!apiSecret) return null;
  // Tokens are signed locally, without a request to purpleUMe.
  return (tokens ??= new AccessToken({ apiSecret }));
}

// Hosts sign in with HOST_PASSCODE. Optional: without it nobody is a host.
export function hostPasscode() {
  const passcode = process.env.HOST_PASSCODE ?? '';
  // The page is public, so a short passcode could be guessed.
  return passcode.length >= 12 ? passcode : null;
}
/** Compares digests, so the time taken says nothing about the passcode. */
export function samePasscode(given, want) {
  const digest = (s) => createHash('sha256').update(String(s)).digest();
  return timingSafeEqual(digest(given), digest(want));
}

// Counts requests per IP address. Kept in memory: on Vercel each instance
// counts for itself, so the limit is a brake, not a wall.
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

/** The checked room and name, or an error message. */
export function parse(body) {
  const room = typeof body?.room === 'string' ? body.room.trim().toLowerCase() : '';
  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  if (!ROOM_RE.test(room)) return { error: 'room: 3 to 40 lowercase letters, digits or dashes' };
  // eslint-disable-next-line no-control-regex
  if (!name || [...name].length > NAME_MAX || /[\u0000-\u001f\u007f]/.test(name)) {
    return { error: `name: 1 to ${NAME_MAX} characters` };
  }
  const seat = body.seat ?? undefined;
  const passcode = typeof body.passcode === 'string' && body.passcode !== '' ? body.passcode : undefined;
  return { room, name, seat, passcode };
}

// The SDK asks for a new token when it reconnects (getToken). It must come
// back as the same participant, so the first answer carries a "seat": the
// identity and an HMAC of it with the room. Only this server can make one, so
// a client cannot take over somebody else's identity (or become a host).
function seatMac(room, identity) {
  return createHmac('sha256', process.env.PURPLEUME_API_SECRET)
    .update([`${ROOM_PREFIX}seat`, room, identity].join('\n'))
    .digest('base64url');
}
export function seatFor(room, identity) {
  return `${identity}.${seatMac(room, identity)}`;
}
/** The identity in a seat made for this room, or null. */
export function identityOf(room, seat) {
  if (typeof seat !== 'string' || !process.env.PURPLEUME_API_SECRET) return null;
  const dot = seat.lastIndexOf('.');
  const identity = seat.slice(0, dot);
  if (dot < 0 || !/^(guest|host)-[0-9a-f-]{36}$/.test(identity)) return null;
  const given = Buffer.from(seat.slice(dot + 1));
  const want = Buffer.from(seatMac(room, identity));
  return given.length === want.length && timingSafeEqual(given, want) ? identity : null;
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

  // Anyone who can open the page gets a token here. In your application,
  // check who is signed in, decide whether they may enter this room and
  // whether they are a host, and take the identity from your user id.
  const room = ROOM_PREFIX + input.room;
  const kept = input.seat === undefined ? null : identityOf(room, input.seat);
  if (input.seat !== undefined && !kept) return json({ error: 'seat: not for this room' }, 400);
  let identity = kept;
  if (!identity) {
    let role = 'guest';
    if (input.passcode !== undefined) {
      const want = hostPasscode();
      if (!want) return json({ error: 'Set HOST_PASSCODE (12 characters or more) on the server to have hosts' }, 403);
      if (!samePasscode(input.passcode, want)) return json({ error: 'wrong host passcode' }, 403);
      role = 'host';
    }
    identity = `${role}-${randomUUID()}`;
  }
  const token = tokenSigner.mint({
    room,
    identity,
    name: input.name,
    ttl: 600, // seconds to join; people already in the call stay connected
    grants: grantsFor(identity),
  });
  return json({ token, seat: seatFor(room, identity), host: identity.startsWith('host-') });
}
