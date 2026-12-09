// POST /api/token {"appointment", "name", "role", "passcode"?, "seat"?}: a
// connection token for one appointment's room.
//
// Before, the server created a session once per appointment
// (opentok.createSession, or vonage.video.createSession), stored its session
// id, and generated a token for that session with a role and connection data.
// A purpleUMe room needs no creating: the name is derived from the
// appointment, and the role becomes grants.
//
// On Vercel this file is a function. On your computer and on Render,
// server.mjs imports it and calls the same POST.
import { randomUUID } from 'node:crypto';

import { AccessToken } from '@purpleume/server';

import { allow, clientIp, identityOf, json, moderatorProofFor, passcodeMatches, roomForAppointment, seatFor } from './_lib.js';

export const NAME_MAX = 40;

// Vonage's token roles as grants. The moderator publishes like a publisher;
// its powers (force mute, force disconnect) are routes on your server.
export const ROLE_GRANTS = {
  publisher: { publish: true, subscribe: true, sources: ['camera', 'microphone', 'screen'], message: true },
  subscriber: { publish: false, subscribe: true, message: true },
  moderator: { publish: true, subscribe: true, sources: ['camera', 'microphone', 'screen'], message: true },
};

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
    room = roomForAppointment(body.appointment);
  } catch (err) {
    return { error: err.message };
  }
  if (!Object.hasOwn(ROLE_GRANTS, body.role)) return { error: 'role: publisher, subscriber or moderator' };
  return { room, name, role: body.role, passcode: body.passcode, seat: body.seat ?? undefined };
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

  // Anyone who can open the page may join as publisher or subscriber here;
  // the moderator needs MODERATOR_PASSCODE. In your application, check who
  // is signed in and whether this appointment is theirs.
  if (input.role === 'moderator' && !passcodeMatches(input.passcode, process.env.MODERATOR_PASSCODE)) {
    return json({ error: 'wrong moderator passcode' }, 403);
  }
  const kept = input.seat === undefined ? null : identityOf(input.room, input.seat);
  if (input.seat !== undefined && !kept) return json({ error: 'seat: not for this appointment' }, 400);
  const identity = kept ?? `user-${randomUUID()}`;

  // Was: opentok.generateToken(sessionId, { role, data: JSON.stringify({ name }), expireTime })
  const token = signer.mint({
    room: input.room,
    identity,
    name: input.name,
    // Was the connection data: the others read it as participant.metadata.
    metadata: JSON.stringify({ role: input.role }),
    ttl: 600, // to join; people already in the room stay connected
    grants: ROLE_GRANTS[input.role],
  });
  return json({
    token,
    identity,
    room: input.room,
    seat: seatFor(input.room, identity),
    moderatorProof: input.role === 'moderator' ? moderatorProofFor(input.room, identity) : undefined,
  });
}
