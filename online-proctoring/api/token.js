// POST /api/token {"exam", "name", "passcode"?, "seat"?}: a connection token
// for one exam room, as a candidate or (with the passcode) as its proctor.
//
// On Vercel this file is a function. On your computer and on Render,
// server.mjs imports it and calls the same POST.
import { randomUUID } from 'node:crypto';

import { AccessToken } from '@purpleume/server';

import { allow, attemptEnded, clientIp, examOf, identityOf, isProctor, json, passcodeOk, seatFor } from './_lib.js';

export const NAME_MAX = 40;

let tokens;
function accessToken() {
  const apiSecret = process.env.PURPLEUME_API_SECRET;
  if (!apiSecret) return null;
  // Signed locally with a key derived from the secret: no request to purpleUMe.
  return (tokens ??= new AccessToken({ apiSecret }));
}

// purpleume:excerpt start
// Candidates send their camera, microphone and screen and receive nothing:
// they never see or hear each other. They may not send messages either, but
// they still receive the proctor's warnings. Written out: a token without
// grants allows everything.
export const CANDIDATE_GRANTS = { publish: true, subscribe: false, sources: ['camera', 'microphone', 'screen'], message: false };
// The proctor watches and listens to everyone, sends no media, and sends
// warnings as messages.
export const PROCTOR_GRANTS = { publish: false, subscribe: true, sources: [], message: true };

/** The token of one person in one exam room. The role comes from the identity this server made. */
export function mintFor(signer, exam, identity, name) {
  return signer.mint({
    room: exam, // one room per exam sitting and proctor
    identity,
    name,
    ttl: 600, // seconds to join; people already in the exam stay connected
    grants: isProctor(identity) ? PROCTOR_GRANTS : CANDIDATE_GRANTS,
  });
}
// purpleume:excerpt end

/** The checked input, or an error message. */
export function parse(body) {
  const { exam, error } = examOf(body);
  if (error) return { error };
  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  // eslint-disable-next-line no-control-regex
  if (!name || [...name].length > NAME_MAX || /[\u0000-\u001f\u007f]/.test(name)) {
    return { error: `name: 1 to ${NAME_MAX} characters` };
  }
  const passcode = typeof body.passcode === 'string' && body.passcode !== '' ? body.passcode : undefined;
  return { exam, name, passcode, seat: body.seat ?? undefined };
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
    identity = identityOf(input.exam, input.seat);
    if (!identity) return json({ error: 'seat: not for this exam' }, 400);
    if (attemptEnded(identity)) return json({ error: 'the proctor ended this attempt' }, 403);
  } else {
    // Anyone who opens the page is a candidate here. In your application,
    // check that the signed-in user is booked for this sitting, and use the
    // attempt id as the identity. The passcode stands in for staff sign-in.
    if (input.passcode !== undefined && !passcodeOk(input.passcode)) return json({ error: 'wrong proctor passcode' }, 403);
    identity = `${input.passcode !== undefined ? 'proctor' : 'candidate'}-${randomUUID()}`;
  }

  const token = mintFor(signer, input.exam, identity, input.name);
  return json({ token, identity, proctor: isProctor(identity), seat: seatFor(input.exam, identity) });
}
