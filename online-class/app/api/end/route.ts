import { ApiError } from '@purpleume/server';

import { currentSession, endSession, handle, json, purpleume, store } from '@/lib/server';

// POST /api/end: the teacher ends the class. Everyone is disconnected, and the
// class code stops working.
export async function POST() {
  return handle(async () => {
    const session = await currentSession();
    if (session?.role !== 'teacher') return json({ error: 'teachers only' }, 403);

    const info = await store().getClass(session.code);
    // The code goes first, so that nobody gets a new token for the room.
    await store().endClass(session.code);
    if (info) {
      try {
        await purpleume().rooms.close(info.room);
      } catch (err) {
        // not_found: nobody was in the room.
        if (!(err instanceof ApiError && err.code === 'not_found')) throw err;
      }
    }
    await endSession();
    return new Response(null, { status: 204 });
  });
}
