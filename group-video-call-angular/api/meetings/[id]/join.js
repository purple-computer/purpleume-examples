// POST /api/meetings/<id>/join {"name": "..."}: anyone with the link enters
// a name. The server makes the identity and keeps it, with the meeting, in a
// signed cookie: the same person after a reload, and nobody can pick
// someone else's.
import { randomUUID } from 'node:crypto';

import { body, cleanName, cookieHeader, handle, json, meetingIdOf, roomOf } from '../../_lib.js';

/** @param {Request} request */
export async function POST(request) {
  return handle(async () => {
    const meeting = meetingIdOf(request);
    if (!roomOf(meeting)) return json({ error: 'no such meeting' }, 404);
    const name = cleanName((await body(request)).name);
    if (!name) return json({ error: 'enter your name' }, 400);
    const attendee = { meeting, identity: `u-${randomUUID()}`, name };
    return new Response(null, { status: 204, headers: { 'set-cookie': cookieHeader(attendee), 'cache-control': 'no-store' } });
  });
}
