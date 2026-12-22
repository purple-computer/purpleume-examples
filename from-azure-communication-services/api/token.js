// POST /api/token {"room"}: a connection token for one room, for the signed-in user.
//
// Before, this endpoint created an Azure Communication Services identity for
// the user, stored it next to your own user id, and issued a token with the
// "voip" scope. The Rooms API held who may enter which room.
// Now your own user id is the identity, and the token names the room and what
// the user may do there.
//
// On Vercel this file is a function. On your computer and on Render,
// server.mjs imports it and calls the same POST.
import { AccessToken } from '@purpleume/server';

import { ROOM_RE, allow, clientIp, json, userOf } from './_lib.js';

// Rooms had roles: Presenter, Collaborator, Attendee and Consumer. Here you
// write out what a role may do. Anything left out of grants is allowed.
export const GRANTS = {
  presenter: { publish: true, subscribe: true, sources: ['camera', 'microphone', 'screen'], message: false },
  attendee: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false },
  consumer: { publish: false, subscribe: true, sources: [], message: false },
};

/**
 * Was: the participants and roles you kept with RoomsClient. Look them up in
 * your own database here, and return null for someone who may not enter.
 */
export function roleIn(_user, _room) {
  return 'attendee';
}

let tokens;
function accessToken() {
  const apiSecret = process.env.PURPLEUME_API_SECRET;
  if (!apiSecret) return null;
  return (tokens ??= new AccessToken({ apiSecret })); // signs locally, no request to purpleUMe
}

export async function POST(request) {
  if (!allow(clientIp(request))) return json({ error: 'too many requests, slow down' }, 429);
  const signer = accessToken();
  if (!signer) {
    console.error('Set PURPLEUME_API_SECRET (see .env.example).');
    return json({ error: 'Set PURPLEUME_API_SECRET on the server' }, 500);
  }

  // Check who is asking before you issue a token. Use your own sign-in here.
  const user = userOf(request);
  if (!user) return json({ error: 'sign in first' }, 401);

  const body = await request.json().catch(() => null);
  const room = typeof body?.room === 'string' ? body.room.trim().toLowerCase() : '';
  if (!ROOM_RE.test(room)) return json({ error: 'room: 3 to 64 lowercase letters, digits or dashes' }, 400);
  const role = roleIn(user, room);
  if (!role) return json({ error: 'you may not enter this room' }, 403);

  // Was:
  //   const identityClient = new CommunicationIdentityClient(CONNECTION_STRING);
  //   const { token } = await identityClient.getToken({ communicationUserId }, ['voip']);
  const token = signer.mint({
    room, // required: a token is for one room
    identity: user.id, // your own user id
    name: user.name, // was: createCallAgent(credential, { displayName })
    ttl: 600, // seconds to join; people already in the room stay connected
    grants: GRANTS[role],
  });
  return json({ token, room, identity: user.id });
}
