// POST /api/token {"room", "passcode", "seat"?}: the two tokens of the demo
// room, one for the sender panel and one for the viewer panel. With a seat
// (a reconnect), the one token of that seat.
//
// POST /api/token {"room", "passcode", "clip": true}: a token for FFmpeg to
// send a test clip into the room over WHIP.
//
// On Vercel this file is a function. On your computer and on Render,
// server.mjs imports it and calls the same POST.
import { randomUUID } from 'node:crypto';

import { AccessToken } from '@purpleume/server';

import { gate, identityOf, json, roomOf, seatFor } from './_lib.js';

/** Where FFmpeg sends the clip. The token says which room. */
export const WHIP_URL = 'https://global.rtc.purpleume.com/whip';

let tokens;
function accessToken() {
  // Signed locally with a key derived from the secret: no request to purpleUMe.
  return (tokens ??= new AccessToken({ apiSecret: process.env.PURPLEUME_API_SECRET }));
}

// purpleume:excerpt start
// The sender sends its camera and receives nothing; the viewer receives and
// sends nothing. Written out: a token without grants allows everything.
export const SENDER_GRANTS = { publish: true, subscribe: false, sources: ['camera'], message: false };
export const VIEWER_GRANTS = { publish: false, subscribe: true, sources: [], message: false };
// WHIP sends video as the camera source, and the clip's sound as the microphone.
export const CLIP_GRANTS = { publish: true, subscribe: false, sources: ['camera', 'microphone'], message: false };

/** The token of one panel (or of the clip) in the demo room. */
export function mintFor(signer, room, identity) {
  const role = identity.slice(0, identity.indexOf('-'));
  const sends = role !== 'viewer';
  return signer.mint({
    room,
    identity,
    name: { sender: 'Your camera', viewer: 'Viewer', clip: 'Test clip' }[role],
    ttl: role === 'clip' ? 3600 : 600, // seconds to join; people already in the room stay connected
    grants: { sender: SENDER_GRANTS, viewer: VIEWER_GRANTS, clip: CLIP_GRANTS }[role],
    // Moderation on for what this token sends, whatever the project's default.
    ...(sends ? { moderation: true } : {}),
  });
}
// purpleume:excerpt end

export async function POST(request) {
  const { response, body } = await gate(request);
  if (response) return response;
  const { room, error } = roomOf(body);
  if (error) return json({ error }, 400);
  const signer = accessToken();

  if (body.seat !== undefined) {
    // A reconnect of one panel: the same identity, so the same role.
    const identity = identityOf(room, body.seat);
    if (!identity) return json({ error: 'seat: not for this room' }, 400);
    return json({ token: mintFor(signer, room, identity), identity, seat: body.seat });
  }
  if (body.clip === true) {
    const identity = `clip-${randomUUID()}`;
    return json({ token: mintFor(signer, room, identity), identity, whipUrl: WHIP_URL });
  }
  const panel = (role) => {
    const identity = `${role}-${randomUUID()}`;
    return { token: mintFor(signer, room, identity), identity, seat: seatFor(room, identity) };
  };
  return json({ room, sender: panel('sender'), viewer: panel('viewer') });
}
