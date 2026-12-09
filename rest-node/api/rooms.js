// GET /api/rooms: every room open now (rooms.listAll).
// GET /api/rooms?room=<name>: one open room and the people in it, with their
// tracks (rooms.get, participants.listAll). Console only.
import { isValidRoom } from '@purpleume/server';

import { adminOnly } from '../lib/admin.js';
import { json } from '../lib/http.js';
import { purpleume } from '../lib/purpleume.js';

export async function GET(request) {
  return adminOnly(request, async () => {
    const name = new URL(request.url).searchParams.get('room');
    if (name === null) {
      const rooms = [];
      // listAll fetches page after page; stop at 500 for one screen.
      for await (const room of purpleume().rooms.listAll({ limit: 100 })) {
        rooms.push(room);
        if (rooms.length >= 500) break;
      }
      return json({ rooms });
    }
    if (!isValidRoom(name)) return json({ error: 'not a room name' }, 400);
    // Both throw not_found once the room has ended: passed on as 404.
    const room = await purpleume().rooms.get(name);
    const participants = [];
    for await (const p of purpleume().participants.listAll(name)) {
      participants.push({
        identity: p.identity,
        name: p.name ?? null,
        joinedAt: p.joinedAt,
        connection: p.connection ?? null,
        tracks: p.tracks.map((t) => ({ source: t.source, muted: t.muted })),
      });
    }
    return json({ room, participants });
  });
}
