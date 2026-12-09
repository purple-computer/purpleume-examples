import { ApiError } from '@purpleume/server';

import { endCall, getCall, roomOf } from '@/lib/calls';
import { handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';
import { isHost } from '@/lib/people';
import { rest } from '@/lib/purpleume';

// POST /api/calls/<id>/end: the links stop working, and the room is closed.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    if (!isHost(request)) return json({ error: 'coordinators only' }, 401);
    const call = await getCall(kv(), (await params).id);
    if (!call) return json({ error: 'no such call' }, 404);
    await endCall(kv(), call, Date.now());
    try {
      await rest().rooms.close(roomOf(call.id));
    } catch (err) {
      // not_found: nobody was in the room.
      if (!(err instanceof ApiError && err.code === 'not_found')) throw err;
    }
    return json({ ended: true });
  });
}
