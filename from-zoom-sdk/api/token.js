// POST /api/token {"topic", "name", "passcode"?, "seat"?}: a connection token
// for one session.
//
// Before, this endpoint was the signature endpoint of your Zoom Video SDK
// app: it signed a JWT with the SDK key and secret, and the page passed it
// to client.join(topic, signature, userName). Now it signs a purpleUMe token
// from the same payload, and the page joins with it.
//
// On Vercel this file is a function. On your computer and on Render,
// server.mjs imports it and calls the same POST.
import { randomUUID } from 'node:crypto';

import { AccessToken } from '@purpleume/server';

import { fromZoomSignature, roomForTopic } from './_zoom.js';
import { allow, clientIp, identityOf, isHost, json, passcodeOk, seatFor } from './_lib.js';

export const NAME_MAX = 40;
export const TOPIC_MAX = 200; // as long as a Zoom session topic

let tokens;
function accessToken() {
  const apiSecret = process.env.PURPLEUME_API_SECRET;
  if (!apiSecret) return null;
  // Signed locally with a key derived from the secret: no request to purpleUMe.
  return (tokens ??= new AccessToken({ apiSecret }));
}

/**
 * The payload the Zoom version signed, unchanged: the session topic, the
 * host role, and your id for the user. `iat`, `exp` and `app_key` were about
 * the JWT itself; `ttl` below takes the place of `exp`.
 */
export function zoomPayloadFor(topic, identity, host) {
  const iat = Math.floor(Date.now() / 1000);
  return { app_key: 'ZOOM_SDK_KEY', version: 1, tpc: topic, role_type: host ? 1 : 0, user_identity: identity, iat, exp: iat + 7200 };
}

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;

/** The checked input, or an error message. */
export function parse(body) {
  const topic = typeof body?.topic === 'string' ? body.topic.trim() : '';
  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  if (!topic || [...topic].length > TOPIC_MAX || CONTROL.test(topic)) return { error: `topic: 1 to ${TOPIC_MAX} characters` };
  if (!name || [...name].length > NAME_MAX || CONTROL.test(name)) return { error: `name: 1 to ${NAME_MAX} characters` };
  const passcode = typeof body.passcode === 'string' && body.passcode !== '' ? body.passcode : undefined;
  return { topic, name, passcode, seat: body.seat ?? undefined };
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
    identity = identityOf(roomForTopic(input.topic), input.seat);
    if (!identity) return json({ error: 'seat: not for this session' }, 400);
  } else {
    // The host passcode stands in for your sign-in. Your signature endpoint
    // set role_type from your user's role: do the same here.
    if (input.passcode !== undefined && !passcodeOk(input.passcode)) return json({ error: 'wrong host passcode' }, 403);
    identity = `${input.passcode !== undefined ? 'host' : 'user'}-${randomUUID()}`;
  }

  // purpleume:excerpt start
  // Was:
  //   const signature = jwt.sign(zoomPayloadFor(topic, identity, host), ZOOM_SDK_SECRET, { algorithm: 'HS256' });
  //   return { signature }; // then client.join(topic, signature, userName)
  const payload = zoomPayloadFor(input.topic, identity, isHost(identity));
  const { room, host, metadata, grants, dropped } = fromZoomSignature(payload);
  if (dropped.length) console.warn(`not in a purpleUMe token: ${dropped.join(', ')}`);

  const token = signer.mint({
    room, // the session: it starts with the first person and ends with the last
    identity,
    name: input.name, // was the userName of client.join, shown to the others
    metadata, // {"role":"host"} lets every page show who the host is
    ttl: 600, // seconds to join; people already in the session stay connected
    grants, // { publish, subscribe, sources: ['camera', 'microphone', 'screen'], message }
  });
  // No SDK key in the page and no topic to pass to join: the room is in the token.
  return json({ token, identity, host, room, seat: seatFor(room, identity) });
  // purpleume:excerpt end
}
