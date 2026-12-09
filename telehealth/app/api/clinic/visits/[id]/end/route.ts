import { ApiError } from '@purpleume/server';

import { handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';
import { clinicianOf } from '@/lib/people';
import { rest } from '@/lib/purpleume';
import { endVisit, forClinic, roomOf } from '@/lib/visits';

// POST /api/clinic/visits/<id>/end: End visit. The visit first, so that nobody
// gets a new token, then the room, which disconnects both sides.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    if (!clinicianOf(request)) return json({ error: 'sign in as a clinician' }, 401);
    const { id } = await params;
    const result = await endVisit(kv(), id, Date.now());
    if ('error' in result) return json({ error: 'no such visit' }, 404);
    try {
      await rest().rooms.close(roomOf(id));
    } catch (err) {
      // not_found: nobody was in the room, so it had ended by itself.
      if (!(err instanceof ApiError && err.code === 'not_found')) throw err;
    }
    return json(forClinic(result.visit));
  });
}
