// POST /api/token {"link", "name", "seat"?}: a connection token for the
// lesson's room, as the tutor or the student.
//
// On Vercel this file is a function. On your computer and on Render,
// server.mjs imports it and calls the same POST.
import { randomUUID } from 'node:crypto';

import { AccessToken } from '@purpleume/server';

import { allow, cleanName, clientIp, identityOf, json, lessonOf, seatFor } from './_lib.js';

// Written out: a token without grants allows everything. Both sides draw on
// the board, so both may send messages.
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
  // The link says which room and which role: a page cannot ask for others.
  const lesson = lessonOf(body?.link);
  if (!lesson) return json({ error: 'link: not a lesson of this server, or expired' }, 403);
  const name = cleanName(body?.name);
  if (!name) return json({ error: 'name: 1 to 40 characters' }, 400);
  const kept = body?.seat === undefined ? null : identityOf(lesson.room, body.seat);
  if (body?.seat !== undefined && (!kept || !kept.startsWith(`${lesson.role}-`))) return json({ error: 'seat: not for this lesson' }, 400);
  const identity = kept ?? `${lesson.role}-${randomUUID()}`;

  const token = signer.mint({
    room: lesson.room,
    identity,
    name,
    metadata: JSON.stringify({ role: lesson.role }),
    ttl: 600, // seconds to join; people already in the lesson stay connected
    grants: GRANTS,
  });
  return json({ token, identity, role: lesson.role, room: lesson.room, seat: seatFor(lesson.room, identity) });
}
