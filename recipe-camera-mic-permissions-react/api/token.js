// POST /api/token {"room", "name", "camera", "microphone", "seat"?}: a
// connection token for one room, allowing only what the device check found.
//
// On Vercel this file is a function. On your computer and on Render,
// server.mjs imports it and calls the same POST.
import { randomUUID } from 'node:crypto';

import { AccessToken } from '@purpleume/server';

import { ROOM_RE, allow, clientIp, identityOf, json, seatFor } from './_lib.js';

export const NAME_MAX = 40;

/**
 * The grants for what the person can send. Written out: a token without
 * grants allows everything. Someone whose camera was refused gets a token
 * for the microphone only, so the server agrees with what the page shows;
 * someone with neither joins to watch and listen.
 */
export function grantsFor({ camera, microphone }) {
  const sources = [...(camera ? ['camera'] : []), ...(microphone ? ['microphone'] : [])];
  return sources.length > 0
    ? { publish: true, subscribe: true, sources, message: false }
    : { publish: false, subscribe: true, message: false };
}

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
  if (typeof body.camera !== 'boolean' || typeof body.microphone !== 'boolean') {
    return { error: 'camera and microphone: true or false' };
  }
  return { room, name, camera: body.camera, microphone: body.microphone, seat: body.seat ?? undefined };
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
    grants: grantsFor(input),
  });
  return json({ token, identity, seat: seatFor(input.room, identity) });
}
