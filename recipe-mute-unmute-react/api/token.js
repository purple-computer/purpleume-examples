// POST /api/token {"room", "name", "passcode"?, "seat"?}: a connection token.
//
// On Vercel this file is a function. On your computer and on Render,
// server.mjs imports it and calls the same POST.
import { randomUUID, timingSafeEqual } from 'node:crypto';

import { AccessToken } from '@purpleume/server';

import { ROOM_RE, allow, clientIp, json, readSeat, seatFor } from './_lib.js';

export const NAME_MAX = 40;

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
  const passcode = typeof body.passcode === 'string' && body.passcode !== '' ? body.passcode : undefined;
  return { room, name, passcode, seat: body.seat ?? undefined };
}

function passcodeMatches(given) {
  const want = process.env.HOST_PASSCODE;
  if (!want || typeof given !== 'string') return false;
  const a = Buffer.from(given);
  const b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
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

  let identity;
  let role;
  if (input.seat !== undefined) {
    // The SDK reconnects: the same identity and role as before.
    const seat = readSeat(input.room, input.seat);
    if (!seat) return json({ error: 'seat: not for this room' }, 400);
    ({ identity, role } = seat);
  } else {
    // In your application, take the role from your user's record, not from a
    // shared passcode, and the identity from your user id.
    if (input.passcode !== undefined && !passcodeMatches(input.passcode)) {
      return json({ error: 'wrong host passcode' }, 403);
    }
    identity = `user-${randomUUID()}`;
    role = input.passcode !== undefined ? 'host' : 'guest';
  }

  const token = tokenSigner.mint({
    room: input.room,
    identity,
    name: input.name,
    // Everyone sees who the host is; only the seat proves it to this server.
    metadata: JSON.stringify({ role }),
    ttl: 600, // seconds to join; people already in the call stay connected
    // Written out: a token without grants allows everything.
    grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false },
  });
  return json({ token, identity, role, seat: seatFor(input.room, identity, role) });
}
