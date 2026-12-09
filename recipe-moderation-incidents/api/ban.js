// POST /api/ban {"room", "identity", "note"?}: take a flagged participant out
// of a room they are in now, and keep them out. Staff only (lib/staff.js).
//
// participants.remove with ban: true disconnects them and refuses the same
// identity in that room until the tokens they hold expire. Your token route
// has to stop minting new ones for them: see the README.
import { isValidIdentity, isValidRoom } from '@purpleume/server';

import { json, readJson } from '../lib/http.js';
import { purpleume } from '../lib/purpleume.js';
import { staffOnly } from '../lib/staff.js';

export const NOTE_MAX = 200;

export async function POST(request) {
  return staffOnly(request, async () => {
    const body = await readJson(request);
    const room = body?.room;
    const identity = body?.identity;
    const note = typeof body?.note === 'string' ? body.note.trim().slice(0, NOTE_MAX) : '';
    if (!isValidRoom(room) || !isValidIdentity(identity)) return json({ error: 'room and identity are required' }, 400);

    // A participant who is not in the room answers not_found (404 from staffOnly).
    await purpleume().participants.remove(room, identity, { ban: true });

    // The decision and its reason, for appeals. Keep this in your database.
    console.log(JSON.stringify({ event: 'participant_banned', room, identity, note, by: 'staff', at: new Date().toISOString() }));
    return new Response(null, { status: 204 });
  });
}
