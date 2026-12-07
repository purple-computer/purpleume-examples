import { tokenDecision } from '@/lib/rules';
import { bookingFor, closeEndedRoomsSoon, handle, json, limited, mint } from '@/lib/server';

// POST /api/bookings/<id>/token?as=client|consultant: a token for the
// booking's room. Only for a paid booking, only from a few minutes before the
// start until the end, and never valid past the end. The page also asks again
// (getToken) when it has to reconnect.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const slow = await limited(request, null, 'token', 30, 60);
    if (slow) return slow;
    closeEndedRoomsSoon();
    const found = await bookingFor((await params).id, new URL(request.url).searchParams.get('as'));
    if (!found) return json({ error: 'no such booking' }, 404);
    const decision = tokenDecision(found.booking, Date.now());
    if (!decision.ok) return json({ error: decision.error }, decision.status);
    return json({ token: mint(found.booking, found.role, decision.ttl) });
  });
}
