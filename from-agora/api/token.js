// POST /api/token {"channel", "name", "role", "passcode"?, "seat"?}: a
// connection token for one channel, as host or as audience.
//
// Before, this endpoint called
//   RtcTokenBuilder.buildTokenWithUid(APP_ID, APP_CERTIFICATE, channel, uid, role, expire, expire)
// and the page also needed the App ID. Now one secret signs a token that
// names the room, the identity and what it may do; the page needs nothing else.
//
// On Vercel this file is a function. On your computer and on Render,
// server.mjs imports it and calls the same POST.
import { AccessToken } from '@purpleume/server';

import { ROLE_GRANTS, identityForUid, roomForChannel } from './_agora.js';
import { allow, clientIp, identityOf, json, passcodeMatches, seatFor } from './_lib.js';

export const NAME_MAX = 40;

let tokens;
function accessToken() {
  const apiSecret = process.env.PURPLEUME_API_SECRET;
  if (!apiSecret) return null;
  return (tokens ??= new AccessToken({ apiSecret }));
}

/** The checked input, or an error message. */
export function parse(body) {
  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  // eslint-disable-next-line no-control-regex
  if (!name || [...name].length > NAME_MAX || /[\u0000-\u001f\u007f]/.test(name)) {
    return { error: `name: 1 to ${NAME_MAX} characters` };
  }
  let room;
  try {
    room = roomForChannel(typeof body.channel === 'string' ? body.channel.trim() : '');
  } catch (err) {
    return { error: err.message };
  }
  const role = body.role === 'host' ? 'host' : body.role === 'audience' ? 'audience' : null;
  if (!role) return { error: 'role: host or audience' };
  return { room, name, role, passcode: body.passcode, seat: body.seat ?? undefined };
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

  // Anyone may watch. Hosting needs HOST_PASSCODE here; in your application,
  // check who is signed in and whether they may host this channel.
  if (input.role === 'host' && !passcodeMatches(input.passcode, process.env.HOST_PASSCODE)) {
    return json({ error: 'wrong host passcode' }, 403);
  }

  // A seat keeps the uid across reconnects and role changes.
  const kept = input.seat === undefined ? null : identityOf(input.room, input.seat);
  if (input.seat !== undefined && !kept) return json({ error: 'seat: not for this channel' }, 400);
  const identity = kept ?? identityForUid();

  const token = signer.mint({
    room: input.room,
    identity, // "uid-1234567": the Agora uid, as a string
    name: input.name,
    // The role, for the others' screens (who is on stage). Grants decide what
    // the token allows; metadata is only information.
    metadata: JSON.stringify({ role: input.role }),
    ttl: 600, // to join: an expired token does not end the stream, as an Agora token did
    grants: ROLE_GRANTS[input.role],
  });
  return json({ token, identity, room: input.room, role: input.role, seat: seatFor(input.room, identity) });
}
