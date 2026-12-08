// POST /api/close {"room"}: closes an open room. Everyone in it is
// disconnected with the reason room_closed, at once. Staff only.
//
// The name is not used up: anyone with a valid token for it can open the room
// again, so stop issuing tokens for a room you want to stay closed.
import { isValidRoom } from '@purpleume/server';

import { json, readJson } from '../lib/http.js';
import { purpleume } from '../lib/purpleume.js';
import { staffOnly } from '../lib/staff.js';

export async function POST(request) {
  return staffOnly(request, async () => {
    const room = (await readJson(request))?.room;
    if (!isValidRoom(room)) return json({ error: 'room is required' }, 400);
    await purpleume().rooms.close(room);
    // Who closed which room, and when. Keep this in your database.
    console.log(JSON.stringify({ event: 'room_closed', room, at: new Date().toISOString() }));
    return new Response(null, { status: 204 });
  });
}
