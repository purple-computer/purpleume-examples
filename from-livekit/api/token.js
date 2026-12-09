// POST /api/token {"room", "name", "seat"?}: a connection token for one room.
//
// Before, this endpoint made a LiveKit AccessToken from the API key and secret
// of your LiveKit project, added a VideoGrant and returned the JWT together
// with the server URL. Now it returns a purpleUMe token, and no URL: the
// token's region decides where the browser connects.
//
// On Vercel this file is a function. On your computer and on Render,
// server.mjs imports it and calls the same POST.
import { randomUUID } from 'node:crypto';

import { AccessToken } from '@purpleume/server';

import { fromVideoGrant, ttlSeconds } from './_grants.js';
import { ROOM_RE, allow, clientIp, identityOf, json, seatFor } from './_lib.js';

export const NAME_MAX = 40;

let tokens;
function accessToken() {
  const apiSecret = process.env.PURPLEUME_API_SECRET;
  if (!apiSecret) return null;
  // Signed locally with a key derived from the secret, like LiveKit's
  // toJwt(): no request to purpleUMe.
  return (tokens ??= new AccessToken({ apiSecret }));
}

/**
 * The grant this app gave on LiveKit, unchanged: everyone may join the room,
 * publish camera, microphone and screen, subscribe, and send data.
 */
export function videoGrantFor(room) {
  return {
    roomJoin: true,
    room,
    canPublish: true,
    canSubscribe: true,
    canPublishData: true,
    canPublishSources: ['camera', 'microphone', 'screen_share'],
  };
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
  // keep the sign-in check your LiveKit endpoint had in front of it.
  const kept = input.seat === undefined ? null : identityOf(input.room, input.seat);
  if (input.seat !== undefined && !kept) return json({ error: 'seat: not for this room' }, 400);
  const identity = kept ?? `user-${randomUUID()}`;

  // purpleume:excerpt start
  // Was:
  //   const at = new AccessToken(LIVEKIT_API_KEY, LIVEKIT_API_SECRET, { identity, name, ttl: '10m' });
  //   at.addGrant(videoGrantFor(room));
  //   return { token: await at.toJwt(), serverUrl: LIVEKIT_URL };
  const { room, grants, dropped } = fromVideoGrant(videoGrantFor(input.room));
  if (dropped.length) console.warn(`not in a purpleUMe token: ${dropped.join(', ')}`);

  const token = signer.mint({
    room,
    identity,
    name: input.name,
    ttl: ttlSeconds('10m'), // to join; people already in the room stay connected
    // { publish, subscribe, message, sources: ['camera', 'microphone', 'screen'] }
    grants,
  });
  // No serverUrl: Room.connect finds the region and the closest edge from the token.
  return json({ token, identity, seat: seatFor(room, identity) });
  // purpleume:excerpt end
}
