// POST /api/token {"room", "name", "seat"?}: a connection token for one room.
//
// Before, this endpoint made a Twilio AccessToken from your account SID, an
// API key SID and its secret, with the identity, and added a VideoGrant that
// may or may not name a room. The page then called connect(token, { name }).
// Now the room is always inside the token, and one secret signs it.
//
// On Vercel this file is a function. On your computer and on Render,
// server.mjs imports it and calls the same POST.
import { randomUUID } from 'node:crypto';

import { AccessToken } from '@purpleume/server';

import { ROOM_RE, allow, clientIp, identityOf, json, seatFor } from './_lib.js';

export const NAME_MAX = 40;
// Written out: a token without grants allows everything. This call sends
// camera and microphone; it uses no messages (the replacement of data tracks).
export const GRANTS = { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false };

let tokens;
function accessToken() {
  const apiSecret = process.env.PURPLEUME_API_SECRET;
  if (!apiSecret) return null;
  // Signed locally, like token.toJwt(): no request to purpleUMe.
  return (tokens ??= new AccessToken({ apiSecret }));
}

/** The checked input, or an error message. */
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

export async function POST(request) {
  if (!allow(clientIp(request))) return json({ error: 'too many requests, slow down' }, 429);

  const signer = accessToken();
  if (!signer) {
    console.error('Set PURPLEUME_API_SECRET (see .env.example).');
    return json({ error: 'Set PURPLEUME_API_SECRET on the server' }, 500);
  }

  const input = parse(await request.json().catch(() => null));
  if (input.error) return json({ error: input.error }, 400);

  // Anyone who can open the page gets a token here. In your application,
  // keep the sign-in check your Twilio token endpoint had.
  const kept = input.seat === undefined ? null : identityOf(input.room, input.seat);
  if (input.seat !== undefined && !kept) return json({ error: 'seat: not for this room' }, 400);
  const identity = kept ?? `user-${randomUUID()}`;

  // Was:
  //   const token = new AccessToken(ACCOUNT_SID, API_KEY_SID, API_KEY_SECRET, { identity, ttl: 600 });
  //   token.addGrant(new VideoGrant({ room }));
  //   return token.toJwt();
  const token = signer.mint({
    room: input.room, // required: a token is for one room
    identity,
    name: input.name, // shown to the others; Twilio had only the identity
    ttl: 600, // to join; people already in the room stay connected
    grants: GRANTS,
  });
  return json({ token, identity, seat: seatFor(input.room, identity) });
}
