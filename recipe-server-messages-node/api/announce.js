// POST /api/announce {"room", "text", "to"?}: staff send a notice into a room.
// Staff only (lib/staff.js): the passcode as a Bearer token.
//
// The message goes through the REST API with the API key secret. This server
// does not join the room; everyone in it receives the notice on the message
// event, or only the identity in "to".
import { isValidIdentity, isValidRoom } from '@purpleume/server';

import { json, readJson } from '../lib/http.js';
import { sendNotice, TEXT_MAX } from '../lib/notice.js';
import { staffOnly } from '../lib/staff.js';

/** The checked input, or an error message. */
export function parse(body) {
  const room = typeof body?.room === 'string' ? body.room.trim() : '';
  const text = typeof body?.text === 'string' ? body.text.trim() : '';
  const to = typeof body?.to === 'string' && body.to.trim() !== '' ? body.to.trim() : undefined;
  if (!isValidRoom(room)) return { error: 'room: not a room name' };
  if (!text || [...text].length > TEXT_MAX) return { error: `text: 1 to ${TEXT_MAX} characters` };
  if (to !== undefined && !isValidIdentity(to)) return { error: 'to: not an identity' };
  return { room, text, to };
}

// purpleume:excerpt start
export async function POST(request) {
  return staffOnly(request, async () => {
    const input = parse(await readJson(request));
    if (input.error) return json({ error: input.error }, 400);

    // rooms.sendMessage: POST /v1/rooms/{room}/messages. A not_found (nobody
    // in the room, or "to" is not in it) is answered 404 by staffOnly.
    await sendNotice(input.room, 'announcement', input.text, input.to ? [input.to] : undefined);

    // Who sent what where. Keep this in your database.
    console.log(JSON.stringify({ event: 'announcement_sent', room: input.room, to: input.to ?? null, at: new Date().toISOString() }));
    return new Response(null, { status: 204 });
  });
}
// purpleume:excerpt end
