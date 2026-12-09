// POST /api/token {"room", "name", "cameraOff"?, "passcode"?, "seat"?}: a
// connection token for one room.
//
// Before, this endpoint created the Daily room if needed (POST /v1/rooms),
// then a meeting token (POST /v1/meeting-tokens), and returned the room URL
// and the token. A purpleUMe room needs no creating: it starts when the first
// person joins. The token is signed here, without a request.
//
// On Vercel this file is a function. On your computer and on Render,
// server.mjs imports it and calls the same POST.
import { randomUUID } from 'node:crypto';

import { AccessToken } from '@purpleume/server';

import { fromMeetingTokenProperties } from './_meeting.js';
import { ROOM_RE, allow, clientIp, identityOf, json, ownerProofFor, passcodeMatches, seatFor } from './_lib.js';

export const NAME_MAX = 40;

let tokens;
function accessToken() {
  const apiSecret = process.env.PURPLEUME_API_SECRET;
  if (!apiSecret) return null;
  return (tokens ??= new AccessToken({ apiSecret }));
}

/** The checked input, or an error message. */
export function parse(body) {
  const room = typeof body?.room === 'string' ? body.room.trim() : '';
  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  if (!ROOM_RE.test(room)) return { error: 'room: 1 to 64 letters, digits, "-" or "_"' };
  // eslint-disable-next-line no-control-regex
  if (!name || [...name].length > NAME_MAX || /[\u0000-\u001f\u007f]/.test(name)) {
    return { error: `name: 1 to ${NAME_MAX} characters` };
  }
  return { room, name, cameraOff: body.cameraOff === true, passcode: body.passcode, seat: body.seat ?? undefined };
}

/**
 * The meeting token properties this app gave on Daily, unchanged. The owner
 * is whoever knows HOST_PASSCODE; in your app, the person who booked the room.
 */
export function meetingTokenProperties({ room, name, cameraOff, owner }) {
  return {
    room_name: room,
    user_name: name,
    is_owner: owner,
    exp: Math.floor(Date.now() / 1000) + 600,
    enable_screenshare: true,
    start_video_off: cameraOff,
  };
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
  if (input.passcode && !passcodeMatches(input.passcode, process.env.HOST_PASSCODE)) {
    return json({ error: 'wrong owner passcode' }, 403);
  }

  // Anyone who can open the page gets a token here. In your application,
  // check who is signed in and whether they may enter this room.
  const kept = input.seat === undefined ? null : identityOf(input.room, input.seat);
  if (input.seat !== undefined && !kept) return json({ error: 'seat: not for this room' }, 400);

  const owner = Boolean(input.passcode);
  const t = fromMeetingTokenProperties(meetingTokenProperties({ ...input, owner }), { identity: kept ?? `user-${randomUUID()}` });
  if (t.dropped.length) console.warn(`not in a purpleUMe token: ${t.dropped.join(', ')}`);
  if (t.notBefore && Date.now() / 1000 < t.notBefore) return json({ error: 'the meeting has not started yet' }, 403);

  const token = signer.mint(t.mint);
  const { room, identity } = t.mint;
  return json({
    token,
    identity,
    seat: seatFor(room, identity),
    // Was: is_owner inside the meeting token, read by Daily's servers. Here the
    // page shows the owner's buttons, and the routes they call check this proof.
    owner: t.owner,
    ownerProof: t.owner ? ownerProofFor(room, identity) : undefined,
    join: t.join,
  });
}
