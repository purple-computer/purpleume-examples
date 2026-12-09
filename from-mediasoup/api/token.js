// POST /api/token {"room", "name", "viewer"?, "passcode"?, "seat"?}: a
// connection token for one room.
//
// Before, the page opened a WebSocket to your signaling server and went
// through getRouterRtpCapabilities, join, createWebRtcTransport (twice),
// connectWebRtcTransport and produce, and your server created the router,
// the transports and the producers on a mediasoup worker. Now this endpoint
// signs one purpleUMe token locally, and the page joins with it.
//
// On Vercel this file is a function. On your computer and on Render,
// server.mjs imports it and calls the same POST.
import { randomUUID } from 'node:crypto';

import { AccessToken } from '@purpleume/server';

import { fromMediasoupPeer } from './_mediasoup.js';
import { ROOM_RE, allow, clientIp, identityOf, json, passcodeOk, seatFor } from './_lib.js';

export const NAME_MAX = 40;

let tokens;
function accessToken() {
  const apiSecret = process.env.PURPLEUME_API_SECRET;
  if (!apiSecret) return null;
  // Signed locally with a key derived from the secret: no request to purpleUMe.
  return (tokens ??= new AccessToken({ apiSecret }));
}

/**
 * What the mediasoup version allowed each kind of peer, unchanged: peers and
 * hosts produce microphone, webcam and screen; viewers only consume.
 * Everyone may send data (chat).
 */
export function peerFor(room, identity) {
  const viewer = identity.startsWith('viewer-');
  return {
    roomId: room,
    produce: viewer ? [] : ['mic', 'webcam', 'screen'],
    consume: true,
    dataChannel: true,
    forceTcp: false,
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
  return { room, name, viewer: body.viewer === true, passcode, seat: body.seat ?? undefined };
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
    // A reconnect: the same identity, so the same kind of peer.
    identity = identityOf(input.room, input.seat);
    if (!identity) return json({ error: 'seat: not for this room' }, 400);
  } else {
    // The host passcode stands in for your sign-in: your signaling server
    // knew who the room's host was. Was: the peerId in the WebSocket URL.
    if (input.passcode !== undefined && !passcodeOk(input.passcode)) return json({ error: 'wrong host passcode' }, 403);
    const kind = input.passcode !== undefined ? 'host' : input.viewer ? 'viewer' : 'peer';
    identity = `${kind}-${randomUUID()}`;
  }

  // purpleume:excerpt start
  // Was (protoo requests to your signaling server, then on a worker):
  //   router = rooms.get(roomId) ?? await worker.createRouter({ mediaCodecs });
  //   sendTransport = await router.createWebRtcTransport({ listenInfos, enableUdp, enableTcp });
  //   recvTransport = await router.createWebRtcTransport({ listenInfos, enableUdp, enableTcp });
  //   ...and a check of every produce / consume / produceData request.
  const { room, grants, dropped } = fromMediasoupPeer(peerFor(input.room, identity));
  if (dropped.length) console.warn(`not in a purpleUMe token: ${dropped.join(', ')}`);

  const token = signer.mint({
    room, // starts with the first peer and ends with the last: no router to create or close
    identity, // was the peerId
    name: input.name, // was the displayName of your join request
    metadata: JSON.stringify({ role: identity.startsWith('host-') ? 'host' : 'participant' }),
    ttl: 600, // seconds to join; peers already in the room stay connected
    grants, // { publish, subscribe, sources: ['microphone', 'camera', 'screen'], message }
  });
  // One token in place of the router's RTP capabilities and the transport
  // parameters: Room.connect finds the region and the media servers from it.
  return json({ token, identity, seat: seatFor(room, identity) });
  // purpleume:excerpt end
}
