import { boothRoom, stageRoom, type Session } from '@/lib/event';
import { handle, json } from '@/lib/http';
import { BOOTHS } from '@/lib/program';
import { openRooms } from '@/lib/purpleume';
import { sessionOf } from '@/lib/session';

// GET /api/hall: the expo hall. How many people are in each booth and on the
// stage right now, from the REST API's list of open rooms. A room that is not
// open has nobody in it.
export async function GET(request: Request) {
  return handle(async () => {
    if (!sessionOf<Session>(request)) return json({ error: 'join first' }, 401);
    const open = await openRooms();
    return json({
      stage: open.get(stageRoom()) ?? 0,
      booths: BOOTHS.map((b) => ({ ...b, inside: open.get(boothRoom(b.id)) ?? 0 })),
    });
  });
}
