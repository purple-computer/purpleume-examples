import { answer, current, visitorOf } from '@/lib/desk';
import { body, handle, json } from '@/lib/http';

// POST /api/desk/answer { id }: the concierge answers a waiting guest. The
// request gets a new room; the guest's next poll sees that it was answered.
export async function POST(request: Request) {
  return handle(async () => {
    if (visitorOf(request)?.role !== 'concierge') return json({ error: 'concierge only' }, 403);
    if (await current()) return json({ error: 'end the current call first' }, 409);
    const answered = await answer(String((await body(request)).id ?? ''));
    if (!answered) return json({ error: 'this guest is not waiting any more' }, 409);
    return json({ id: answered.id, hotelRoom: answered.hotelRoom });
  });
}
