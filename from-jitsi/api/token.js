// POST /api/token {"room", "name", "passcode"?, "seat"?}: a connection token
// for one room.
//
// Before, this endpoint signed a JWT for Prosody with the app secret of your
// Jitsi deployment, and the page opened https://<your Jitsi domain>/<room>?jwt=...
// in an iframe (or passed the JWT to lib-jitsi-meet). Now it signs a
// purpleUMe token from the same claims, and the page joins with its own UI.
//
// On Vercel this file is a function. On your computer and on Render,
// server.mjs imports it and calls the same POST.
import { randomUUID } from 'node:crypto';

import { AccessToken } from '@purpleume/server';

import { fromJitsiClaims } from './_claims.js';
import { ROOM_RE, allow, clientIp, identityOf, isModerator, json, passcodeOk, seatFor } from './_lib.js';

export const NAME_MAX = 40;

let tokens;
function accessToken() {
  const apiSecret = process.env.PURPLEUME_API_SECRET;
  if (!apiSecret) return null;
  // Signed locally with a key derived from the secret: no request to purpleUMe.
  return (tokens ??= new AccessToken({ apiSecret }));
}

/**
 * The claims the Jitsi version signed, unchanged: the room, the user with
 * the moderator flag, and screen sharing allowed.
 */
export function jitsiClaimsFor(room, identity, name, moderator) {
  return {
    aud: 'jitsi',
    iss: 'my-app',
    sub: 'meet.example.com',
    room,
    context: {
      user: { id: identity, name, moderator: moderator ? 'true' : 'false' },
      features: { 'screen-sharing': 'true' },
    },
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
  const passcode = typeof body.passcode === 'string' && body.passcode !== '' ? body.passcode : undefined;
  return { room, name, passcode, seat: body.seat ?? undefined };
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

  let identity;
  if (input.seat !== undefined) {
    // A reconnect: the same identity, so the same role.
    identity = identityOf(input.room, input.seat);
    if (!identity) return json({ error: 'seat: not for this room' }, 400);
  } else {
    // The moderator passcode stands in for your sign-in. With Jitsi's JWT
    // auth you set context.user.moderator from your user's role: do the same.
    if (input.passcode !== undefined && !passcodeOk(input.passcode)) return json({ error: 'wrong moderator passcode' }, 403);
    identity = `${input.passcode !== undefined ? 'mod' : 'user'}-${randomUUID()}`;
  }

  // purpleume:excerpt start
  // Was:
  //   const jwt = sign(jitsiClaimsFor(room, identity, name, moderator), JITSI_APP_SECRET, { expiresIn: '1h' });
  //   return { url: `https://meet.example.com/${room}?jwt=${jwt}` };
  const claims = jitsiClaimsFor(input.room, identity, input.name, isModerator(identity));
  const { room, name, metadata, grants, moderator, dropped } = fromJitsiClaims(claims);
  if (dropped.length) console.warn(`not in a purpleUMe token: ${dropped.join(', ')}`);

  const token = signer.mint({
    room, // the room starts with its first participant; no Prosody, no Jicofo
    identity,
    name,
    metadata, // {"role":"moderator"} lets every page show who moderates
    ttl: 600, // seconds to join; people already in the room stay connected
    grants, // { publish, subscribe, sources: ['camera', 'microphone', 'screen'], message }
  });
  // No URL to open: the page joins with this token, and the token stays out
  // of the address bar.
  return json({ token, identity, moderator, seat: seatFor(room, identity) });
  // purpleume:excerpt end
}
