import { finish, visitorOf } from '@/lib/desk';
import { handle, json } from '@/lib/http';
import { notFound, rest } from '@/lib/purpleume';

// POST /api/desk/end: ends the current call. The request first, so the guest
// gets no new token, then the room, which disconnects both sides.
export async function POST(request: Request) {
  return handle(async () => {
    if (visitorOf(request)?.role !== 'concierge') return json({ error: 'concierge only' }, 403);
    const ended = await finish((r) => r.status === 'answered');
    if (ended?.room) {
      try {
        await rest().rooms.close(ended.room);
      } catch (err) {
        // not_found: both had already left, so the room had ended by itself.
        if (!notFound(err)) throw err;
      }
    }
    return json({ ended: ended?.hotelRoom ?? null });
  });
}
