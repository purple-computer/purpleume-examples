// POST /api/token {"room", "name", "seat"?}: a connection token for one room.
//
// On Vercel this file is a function. On your computer and on Render,
// server.mjs imports it and calls the same POST.
import { randomUUID } from 'node:crypto';

import { AccessToken } from '@purpleume/server';

import { ROOM_RE, allow, clientIp, identityOf, json, seatFor } from './_lib.js';

export const NAME_MAX = 40;
// Written out: a token without grants allows everything.
export const GRANTS = { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false };
// The room's class: the ceiling of every layer, and the price of its minutes.
// The first participant fixes it for the room, so every token carries the
// same value. `1080p` needs the Business plan, `2160p` the Enterprise plan.
export const MAX_RESOLUTION = '720p';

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
  if (!ROOM_RE.test(room)) return { error: 'room: 3 to 64 lowercase letters, digits or dashes' };
  // eslint-disable-next-line no-control-regex
  if (!name || [...name].length > NAME_MAX || /[\u0000-\u001f\u007f]/.test(name)) {
    return { error: `name: 1 to ${NAME_MAX} characters` };
  }
  return { room, name, seat: body.seat ?? undefined };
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
  const kept = input.seat === undefined ? null : identityOf(input.room, input.seat);
  if (input.seat !== undefined && !kept) return json({ error: 'seat: not for this room' }, 400);
  const identity = kept ?? `user-${randomUUID()}`;

  const token = tokenSigner.mint({
    room: input.room,
    identity,
    name: input.name,
    ttl: 600, // seconds to join; people already in the call stay connected
    grants: GRANTS,
    maxResolution: MAX_RESOLUTION,
  });
  return json({ token, identity, seat: seatFor(input.room, identity), maxResolution: MAX_RESOLUTION });
}
