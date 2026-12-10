// POST /api/token: a connection token for the app.
//
// Written against the web's Request and Response, so the same code runs as a
// Vercel Function (api/token.js) and in server.mjs (your computer, Railway or
// any container host).
//
// Request:  Authorization: Bearer <CALL_PASSCODE or HOST_PASSCODE>
//           {"room": "...", "name": "...", "seat": "..."?}
// Answer:   {"token": "...", "seat": "...", "host": true | false}
//
// With HOST_PASSCODE the caller joins as a host (identity host-...), and only
// a host may call /api/mute (api/mute.js).
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

import { AccessToken } from '@purpleume/server';

// Room names: lowercase letters, digits and dashes.
export const ROOM_RE = /^[a-z0-9][a-z0-9-]{2,63}$/;
export const NAME_MAX = 40;
// Identities this server makes. The prefix says who is a host.
export const IDENTITY_RE = /^(user|host)-[0-9a-f]{16}$/;
// What the token allows. Written out: a token without grants allows everything.
export const GRANTS = Object.freeze({ publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false });

export function json(body, status = 200) {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
}

/** Compares in constant time, whatever the lengths. */
export function same(given, want) {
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
  if (dot < 0 || !IDENTITY_RE.test(identity)) return null;
  return same(seat.slice(dot + 1), seatMac(secret, room, identity)) ? identity : null;
}

/** The settings, or the first one missing. */
export function configOf(env) {
  const secret = env.PURPLEUME_API_SECRET;
  const call = env.CALL_PASSCODE;
  const host = env.HOST_PASSCODE;
  if (!secret) return { error: 'the token server has no API key: set PURPLEUME_API_SECRET' };
  if (!call || call.length < 12 || !host || host.length < 12) {
    return { error: 'set CALL_PASSCODE and HOST_PASSCODE to at least 12 characters' };
  }
  if (call === host) return { error: 'CALL_PASSCODE and HOST_PASSCODE must differ' };
  return { secret, call, host };
}

/** 'host', 'user' or null, from the passcode in the request. */
export function roleOf(request, config) {
  const given = bearer(request);
  if (!given) return null;
  if (same(given, config.host)) return 'host';
  if (same(given, config.call)) return 'user';
  return null;
}

const signers = new Map();

export async function handleToken(request, env = process.env) {
  if (request.method !== 'POST') return json({ error: 'use POST' }, 405);
  const config = configOf(env);
  if (config.error) return json({ error: config.error }, 500);
  const secret = config.secret;
  // The passcodes stand in for your sign-in. In your application, check the
  // session here, take the identity from your user id and the host role from
  // your own records.
  const role = roleOf(request, config);
  if (!role) return json({ error: 'wrong passcode' }, 401);

  const body = await request.json().catch(() => null);
  const room = typeof body?.room === 'string' ? body.room.trim().toLowerCase() : '';
  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  if (!ROOM_RE.test(room)) return json({ error: 'room: 3 to 64 lowercase letters, digits or dashes' }, 400);
  // eslint-disable-next-line no-control-regex
  if (!name || [...name].length > NAME_MAX || /[\u0000-\u001f\u007f]/.test(name)) {
    return json({ error: `name: 1 to ${NAME_MAX} characters` }, 400);
  }
  let identity = `${role}-${randomBytes(8).toString('hex')}`;
  if (body.seat !== undefined) {
    identity = identityOf(secret, room, body.seat);
    if (!identity || !identity.startsWith(`${role}-`)) return json({ error: 'that seat is not for this room' }, 403);
  }

  let signer = signers.get(secret);
  if (!signer) signers.set(secret, (signer = new AccessToken({ apiSecret: secret })));
  // Signed locally, without a request to purpleUMe.
  const token = signer.mint({
    room,
    identity,
    name,
    ttl: 600, // seconds to join; people already in the call stay connected
    grants: GRANTS,
  });
  return json({ token, seat: seatFor(secret, room, identity), host: role === 'host' });
}
