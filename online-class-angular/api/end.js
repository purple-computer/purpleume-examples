// POST /api/end: the teacher ends the class. Everyone is disconnected, and the
// class code stops working.
import { ApiError } from '@purpleume/server';

import { currentSession, endSession, handle, json, purpleume, store } from './_lib.js';

/** @param {Request} request */
export async function POST(request) {
  return handle(async () => {
    const session = await currentSession(request);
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
    const cookie = await endSession(request);
    return new Response(null, { status: 204, headers: { 'set-cookie': cookie, 'cache-control': 'no-store' } });
  });
}
