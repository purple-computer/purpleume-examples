// POST /api/lesson {"passcode"}: the tutor opens a lesson and gets two links,
// one for the tutor and one to send to the student. In your app this is the
// booked lesson: take the room name from the booking and check that the
// signed-in user is its tutor.
import { randomBytes } from 'node:crypto';

import { allow, clientIp, json, linkFor, passcodeOk } from './_lib.js';

/** How long the links work: the length of a lesson, with some margin. */
export const LINK_SECONDS = 3 * 3600;

export async function POST(request) {
  if (!allow(clientIp(request))) return json({ error: 'too many requests, slow down' }, 429);
  if (!process.env.PURPLEUME_API_SECRET) return json({ error: 'Set PURPLEUME_API_SECRET on the server' }, 500);
  if ((process.env.TUTOR_PASSCODE ?? '').length < 12) return json({ error: 'Set TUTOR_PASSCODE (12 or more characters) on the server' }, 500);

  const body = await request.json().catch(() => null);
  if (!passcodeOk(body?.passcode)) return json({ error: 'wrong passcode' }, 403);

  const room = `lesson-${randomBytes(6).toString('hex')}`;
  const until = Math.floor(Date.now() / 1000) + LINK_SECONDS;
  return json({ room, tutor: linkFor(room, 'tutor', until), student: linkFor(room, 'student', until) });
}
