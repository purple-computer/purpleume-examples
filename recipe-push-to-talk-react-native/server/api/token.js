// POST /api/token: a connection token for the app.
//
//   Authorization: Bearer <CALL_PASSCODE>
//   {"room": "...", "name": "...", "seat": "..."}   (seat only when reconnecting)
//
// On Vercel this file is a function. On your computer and in a container,
// server.mjs imports it and calls the same POST.
import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

import { AccessToken } from '@purpleume/server';

// Room names the app may ask for: lowercase letters, digits and dashes.
export const ROOM_RE = /^[a-z0-9][a-z0-9-]{2,63}$/;
// Display names: 1 to 40 characters, no control characters.
export const NAME_MAX = 40;
// Seconds a token can be used to join. People already in the call stay
// connected when it expires; a reconnect after that asks the app for a new
// one through getToken.
export const TTL = 600;

export function json(body, status = 200) {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
}

let signer;
let signerSecret;
function accessToken(apiSecret) {
  if (signerSecret !== apiSecret) {
    // Tokens are signed locally, without a request to purpleUMe.
    signer = new AccessToken({ apiSecret });
    signerSecret = apiSecret;
  }
  return signer;
}

/** Compares without leaking, through timing, how much of the passcode matched. */
function samePasscode(given, expected) {
  const a = createHash('sha256').update(given).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

/** The checked room, name and seat, or an error message. */
export function parse(body) {
  const room = typeof body?.room === 'string' ? body.room.trim().toLowerCase() : '';
  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  if (!ROOM_RE.test(room)) return { error: 'room: 3 to 64 lowercase letters, digits or dashes' };
  // eslint-disable-next-line no-control-regex
  if (!name || [...name].length > NAME_MAX || /[\u0000-\u001f\u007f]/.test(name)) {
    return { error: `name: 1 to ${NAME_MAX} characters` };
  }
  return { room, name, seat: body.seat ?? undefined };
}

// When the SDK reconnects it asks the app for a new token (getToken), and the
// app must come back as the same participant. The first answer carries a
// "seat": the identity and an HMAC of it with the room. Only this server can
// make one, so an app cannot take over somebody else's identity.
function seatMac(apiSecret, room, identity) {
  return createHmac('sha256', apiSecret).update(['react-native seat', room, identity].join('\n')).digest('base64url');
}
export function seatFor(apiSecret, room, identity) {
  return `${identity}.${seatMac(apiSecret, room, identity)}`;
}
/** The identity in a seat made for this room, or null. */
export function identityOf(apiSecret, room, seat) {
  if (typeof seat !== 'string') return null;
  const dot = seat.lastIndexOf('.');
  const identity = seat.slice(0, dot);
  if (dot < 0 || !/^guest-[0-9a-f-]{36}$/.test(identity)) return null;
  const given = Buffer.from(seat.slice(dot + 1));
  const want = Buffer.from(seatMac(apiSecret, room, identity));
  return given.length === want.length && timingSafeEqual(given, want) ? identity : null;
}

export async function POST(request, env = process.env) {
  const apiSecret = env.PURPLEUME_API_SECRET;
  const passcode = env.CALL_PASSCODE;
  if (!apiSecret) {
    console.error('Set PURPLEUME_API_SECRET (see .env.example).');
    return json({ error: 'Set PURPLEUME_API_SECRET on the server' }, 500);
  }
  if (!passcode || passcode.length < 12) {
    console.error('Set CALL_PASSCODE to at least 12 characters (see .env.example).');
    return json({ error: 'Set CALL_PASSCODE on the server' }, 500);
  }

  // The passcode stands in for your sign-in. In your application, check who
  // is signed in here, decide whether they may enter this room, and take the
  // identity from your user id.
  const auth = request.headers.get('authorization') ?? '';
  const given = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  if (!given || !samePasscode(given, passcode)) return json({ error: 'wrong passcode' }, 401);

  const input = parse(await request.json().catch(() => null));
  if (input.error) return json({ error: input.error }, 400);

  // A fresh identity per join (two people may pick the same name), or the one
  // in the seat when the SDK reconnects.
  const kept = input.seat === undefined ? null : identityOf(apiSecret, input.room, input.seat);
  if (input.seat !== undefined && !kept) return json({ error: 'seat: not for this room' }, 400);
  const identity = kept ?? `guest-${randomUUID()}`;
  const token = accessToken(apiSecret).mint({
    room: input.room,
    identity,
    name: input.name,
    ttl: TTL,
    // An audio room: video cannot be published in it, and it is billed as
    // audio. Written out: a token without grants allows everything.
    maxResolution: 'audio',
    grants: { publish: true, subscribe: true, sources: ['microphone'], message: false },
  });
  return json({ token, seat: seatFor(apiSecret, input.room, identity) });
}
