// POST /api/token {"invite", "name", "seat"?}: a connection token for the
// party's room, and the party's video.
//
// On Vercel this file is a function. On your computer and on Render,
// server.mjs imports it and calls the same POST.
import { randomUUID } from 'node:crypto';

import { AccessToken } from '@purpleume/server';

import { allow, cleanName, clientIp, identityOf, json, partyOf, seatFor } from './_lib.js';

// Written out: a token without grants allows everything. `message: true` lets
// the friend send play, pause, seek and reactions.
export const GRANTS = { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: true };

let tokens;
function accessToken() {
  const apiSecret = process.env.PURPLEUME_API_SECRET;
  if (!apiSecret) return null;
  // Tokens are signed locally, without a request to purpleUMe.
  return (tokens ??= new AccessToken({ apiSecret }));
}

export async function POST(request) {
  if (!allow(clientIp(request))) return json({ error: 'too many requests, slow down' }, 429);
  const signer = accessToken();
  if (!signer) return json({ error: 'Set PURPLEUME_API_SECRET on the server' }, 500);

  const body = await request.json().catch(() => null);
  // The invite says which room: a page cannot ask for any other.
  const party = partyOf(body?.invite);
  if (!party) return json({ error: 'invite: not a party of this server' }, 403);
  const name = cleanName(body?.name);
  if (!name) return json({ error: 'name: 1 to 40 characters' }, 400);
  const kept = body?.seat === undefined ? null : identityOf(party.room, body.seat);
  if (body?.seat !== undefined && !kept) return json({ error: 'seat: not for this party' }, 400);
  const identity = kept ?? `guest-${randomUUID()}`;

  const token = signer.mint({
    room: party.room,
    identity,
    name,
    ttl: 600, // seconds to join; people already in the party stay connected
    grants: GRANTS,
    // Cameras are small tiles beside the film: 720p is plenty, and every
    // token of a room must give the same value.
    maxResolution: '720p',
  });
  return json({ token, identity, seat: seatFor(party.room, identity), room: party.room, video: party.video });
}
