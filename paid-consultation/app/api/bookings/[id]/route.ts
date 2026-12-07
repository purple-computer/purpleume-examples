import { bookingFor, closeEndedRoomsSoon, handle, json, limited } from '@/lib/server';
import { bookingView } from '@/lib/views';

// GET /api/bookings/<id>?as=client|consultant: the booking's status. The
// pages ask every few seconds: the client's page to see the payment arrive
// from the webhook, both pages to know when the consultation can start and
// when it is over.
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const slow = await limited(request, null, 'status', 120, 60);
    if (slow) return slow;
    closeEndedRoomsSoon();
    const found = await bookingFor((await params).id, new URL(request.url).searchParams.get('as'));
    if (!found) return json({ error: 'no such booking' }, 404);
    return json(bookingView(found.booking, found.role, Date.now()));
  });
}
