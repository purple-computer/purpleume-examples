// POST /api/token: a connection token for the app.
//
// Written against the web's Request and Response, so the same code runs as a
// Vercel Function (api/token.js) and in server.mjs (your computer, Railway or
// any container host).
//
// Request:  Authorization: Bearer <CALL_PASSCODE>
//           {"room": "...", "name": "...", "sources": ["camera", "microphone"], "seat": "..."?}
//
// "sources" is what the person allowed on the phone: both, or the microphone
// only. The token allows those and nothing more.
// Answer:   {"token": "...", "seat": "..."}
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

import { AccessToken } from '@purpleume/server';

// Room names: lowercase letters, digits and dashes.
export const ROOM_RE = /^[a-z0-9][a-z0-9-]{2,63}$/;
export const NAME_MAX = 40;
// The sources this app may ever publish.
export const SOURCES = Object.freeze(['camera', 'microphone']);

/** The sources asked for, if they are a non-empty subset of SOURCES; else null. */
export function sourcesOf(asked) {
  if (asked === undefined) return [...SOURCES];
  if (!Array.isArray(asked) || asked.length === 0 || asked.some((s) => !SOURCES.includes(s))) return null;
  return SOURCES.filter((s) => asked.includes(s));
}

export function json(body, status = 200) {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
}

/** Compares in constant time, whatever the lengths. */
function same(given, want) {
  const a = createHash('sha256').update(String(given)).digest();
  const b = createHash('sha256').update(String(want)).digest();
  return timingSafeEqual(a, b);
}

/** The passcode in `Authorization: Bearer ...`, or ''. */
export function bearer(request) {
  const auth = request.headers.get('authorization') ?? '';
  return auth.startsWith('Bearer ') ? auth.slice(7) : '';
}

// The SDK asks for a new token when it reconnects (getToken). It must come
// back as the same participant, so the first answer carries a "seat": the
// identity and an HMAC of it with the room. Only this server can make one.
function seatMac(secret, room, identity) {
  return createHmac('sha256', secret).update(['seat', room, identity].join('\n')).digest('base64url');
}
export function seatFor(secret, room, identity) {
  return `${identity}.${seatMac(secret, room, identity)}`;
}
/** The identity in a seat made for this room, or null. */
export function identityOf(secret, room, seat) {
  if (typeof seat !== 'string') return null;
  const dot = seat.lastIndexOf('.');
  const identity = seat.slice(0, dot);
  if (dot < 0 || !/^user-[0-9a-f]{16}$/.test(identity)) return null;
  return same(seat.slice(dot + 1), seatMac(secret, room, identity)) ? identity : null;
}

const signers = new Map();

export async function handleToken(request, env = process.env) {
  if (request.method !== 'POST') return json({ error: 'use POST' }, 405);
  const secret = env.PURPLEUME_API_SECRET;
  const passcode = env.CALL_PASSCODE;
  if (!secret) {
    console.error('Set PURPLEUME_API_SECRET (see .env.example).');
    return json({ error: 'the token server has no API key' }, 500);
  }
  if (!passcode || passcode.length < 12) {
    console.error('Set CALL_PASSCODE to at least 12 characters (see .env.example).');
    return json({ error: 'the token server has no passcode' }, 500);
  }
  // The passcode stands in for your sign-in. In your application, check the
  // session here and take the identity from your user id.
  const given = bearer(request);
  if (!given || !same(given, passcode)) return json({ error: 'wrong passcode' }, 401);

  const body = await request.json().catch(() => null);
  const room = typeof body?.room === 'string' ? body.room.trim().toLowerCase() : '';
  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  if (!ROOM_RE.test(room)) return json({ error: 'room: 3 to 64 lowercase letters, digits or dashes' }, 400);
  // eslint-disable-next-line no-control-regex
  if (!name || [...name].length > NAME_MAX || /[\u0000-\u001f\u007f]/.test(name)) {
    return json({ error: `name: 1 to ${NAME_MAX} characters` }, 400);
  }
  const sources = sourcesOf(body.sources);
  if (!sources) return json({ error: 'sources: "camera" and "microphone", or "microphone" only' }, 400);
  let identity = `user-${randomBytes(8).toString('hex')}`;
  if (body.seat !== undefined) {
    identity = identityOf(secret, room, body.seat);
    if (!identity) return json({ error: 'that seat is not for this room' }, 403);
  }

  let signer = signers.get(secret);
  if (!signer) signers.set(secret, (signer = new AccessToken({ apiSecret: secret })));
  // Signed locally, without a request to purpleUMe.
  const token = signer.mint({
    room,
    identity,
    name,
    ttl: 600, // seconds to join; people already in the call stay connected
    // Written out: a token without grants allows everything.
    grants: { publish: true, subscribe: true, sources, message: false },
  });
  return json({ token, seat: seatFor(secret, room, identity) });
}
