// GET /api/rooms: the rooms open now, one page (?cursor= for the next).
// GET /api/rooms?room=<name>: one open room and the people in it.
// Staff only (lib/staff.js).
import { isValidRoom } from '@purpleume/server';

import { json } from '../lib/http.js';
import { purpleume } from '../lib/purpleume.js';
import { staffOnly } from '../lib/staff.js';

// purpleume:excerpt start
export async function GET(request) {
  return staffOnly(request, async () => {
    const query = new URL(request.url).searchParams;
    const name = query.get('room');
    if (name !== null) {
      if (!isValidRoom(name)) return json({ error: 'not a room name' }, 400);
      // rooms.get throws not_found once the room has ended.
      const room = await purpleume().rooms.get(name);
      const page = await purpleume().participants.list(name, { limit: 100 });
      const participants = page.data.map((p) => ({
        identity: p.identity,
        name: p.name ?? null,
        joinedAt: p.joinedAt,
        tracks: p.tracks.map((t) => ({ source: t.source, muted: t.muted })),
      }));
      return json({ room, participants, more: page.nextCursor !== null });
    }
    const cursor = query.get('cursor') ?? undefined;
    const page = await purpleume().rooms.list({ cursor, limit: 100 });
    return json({ rooms: page.data, nextCursor: page.nextCursor });
  });
}
// purpleume:excerpt end
