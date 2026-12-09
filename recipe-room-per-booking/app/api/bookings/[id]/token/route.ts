import { getBooking, identityOf, isOnBooking, ttlUntilEnd, windowOf } from '@/lib/bookings';
import { handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';
import { accessToken } from '@/lib/purpleume';
import { USERS, userOf } from '@/lib/session';

// POST /api/bookings/<id>/token: a token for the booking's room, for its host
// and its client, from ten minutes before the start until the end. The page
// asks again (getToken) on every reconnect, so a late reconnect is refused.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    // purpleume:excerpt start
    const userId = userOf(request);
    if (!userId) return json({ error: 'sign in first' }, 401);
    const booking = await getBooking(kv(), (await params).id);
    if (!booking || !isOnBooking(booking, userId)) return json({ error: 'no such booking' }, 404);

    // The time check lives here, on the server; the page's button is a hint.
    const now = Date.now();
    const window = windowOf(booking, now);
    if (window === 'early') return json({ error: 'The call opens ten minutes before the start.' }, 403);
    if (window === 'ended') return json({ error: 'This booking has ended.' }, 410);

    const token = accessToken().mint({
      room: booking.room, // booking-<id>: from the booking, never from the browser
      identity: identityOf(userId),
      name: USERS[userId],
      ttl: ttlUntilEnd(booking, now), // the token does not outlive the slot
      grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'] },
    });
    return json({ token, endsAt: booking.endsAt });
    // purpleume:excerpt end
  });
}
