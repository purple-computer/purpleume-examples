// POST /api/token {"room", "name", "passcode"?, "seat"?}: a connection token
// for one room. With the host passcode, the identity starts with "host-" and
// the page shows the host's buttons.
//
// On Vercel this file is a function. On your computer and on Render,
// server.mjs imports it and calls the same POST.
import { randomUUID } from 'node:crypto';

import { AccessToken } from '@purpleume/server';

import { ROOM_PREFIX, ROOM_RE, allow, clientIp, hostPasscode, identityOf, json, samePasscode, seatFor } from './_lib.js';

export const NAME_MAX = 40;
// Written out: a token without grants allows everything. `message: false`:
// people receive your server's sentence on the end-reason topic but cannot
// send messages themselves. Receiving needs no grant.
export const GRANTS = { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false };

let tokens;
function accessToken() {
  const apiSecret = process.env.PURPLEUME_API_SECRET;
  if (!apiSecret) return null;
  // Tokens are signed locally, without a request to purpleUMe.
  return (tokens ??= new AccessToken({ apiSecret }));
}

/** The checked input, or an error message. */
export function parse(body) {
  const room = typeof body?.room === 'string' ? body.room.trim().toLowerCase() : '';
  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  if (!ROOM_RE.test(room)) return { error: 'room: 3 to 40 lowercase letters, digits or dashes' };
  // eslint-disable-next-line no-control-regex
  if (!name || [...name].length > NAME_MAX || /[\u0000-\u001f\u007f]/.test(name)) {
    return { error: `name: 1 to ${NAME_MAX} characters` };
  }
  const passcode = typeof body.passcode === 'string' && body.passcode !== '' ? body.passcode : undefined;
  return { room, name, seat: body.seat ?? undefined, passcode };
}

export async function POST(request) {
  if (!allow(clientIp(request))) return json({ error: 'too many requests, slow down' }, 429);

  const tokenSigner = accessToken();
  if (!tokenSigner) {
    console.error('Set PURPLEUME_API_SECRET (see .env.example).');
    return json({ error: 'Set PURPLEUME_API_SECRET on the server' }, 500);
  }

  const input = parse(await request.json().catch(() => null));
  if (input.error) return json({ error: input.error }, 400);

  // Anyone who can open the page gets a token here. In your application,
  // check who is signed in, decide whether they may enter this room, and take
  // the identity from your user id.
  const room = ROOM_PREFIX + input.room;
  // A fresh identity per join, or the one in the seat when the SDK reconnects
  // or the user presses Rejoin.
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
    grants: GRANTS,
  });
  return json({ token, identity, host: identity.startsWith('host-'), seat: seatFor(room, identity) });
}
