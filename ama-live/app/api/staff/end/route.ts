import { amaRoom } from '@/lib/ama';
import { handle, json } from '@/lib/http';
import { notFound, rest } from '@/lib/purpleume';
import { isStaff } from '@/lib/staff';

// POST /api/staff/end: ends the session for everyone by closing the room.
export async function POST(request: Request) {
  return handle(async () => {
    if (!isStaff(request)) return json({ error: 'sign in first' }, 401);
    try {
      await rest().rooms.close(amaRoom());
    } catch (err) {
      if (!notFound(err)) throw err; // already empty
    }
    return json({ closed: true });
  });
}
