import { bookingFor, closeEndedRoomsSoon, handle, json, limited, store } from '@/lib/server';
import { bookingView } from '@/lib/views';

// GET /api/bookings/<id>?as=client|coach: the booking's status. The
// pages ask every few seconds: the client's page to see the payment arrive
// from the webhook, both pages to know when the session can start and
// when it is over, the coach's page for the attendance and the client's page
// for the summary after the end.
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const slow = await limited(request, null, 'status', 120, 60);
    if (slow) return slow;
    closeEndedRoomsSoon();
    const found = await bookingFor((await params).id, new URL(request.url).searchParams.get('as'));
    if (!found) return json({ error: 'no such booking' }, 404);
    const { booking, role } = found;
    const [notes, presence] = await Promise.all([store().notes(booking.id), role === 'coach' ? store().presence(booking.id) : []]);
    return json(bookingView(booking, role, Date.now(), notes, presence));
  });
}
