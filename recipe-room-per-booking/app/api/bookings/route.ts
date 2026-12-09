import { createBooking, parseNew } from '@/lib/bookings';
import { handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';
import { userOf } from '@/lib/session';
import { TUTOR } from '@/lib/users';

// POST /api/bookings {"startsAt", "minutes"}: a client books the tutor.
export async function POST(request: Request) {
  return handle(async () => {
    const userId = userOf(request);
    if (!userId) return json({ error: 'sign in first' }, 401);
    if (userId === TUTOR) return json({ error: 'sign in as a client to book' }, 403);
    const fields = parseNew(await request.json().catch(() => null), Date.now());
    if ('error' in fields) return json({ error: fields.error }, 400);
    const booking = await createBooking(kv(), userId, fields.startsAt, fields.minutes);
    return json({ id: booking.id });
  });
}
