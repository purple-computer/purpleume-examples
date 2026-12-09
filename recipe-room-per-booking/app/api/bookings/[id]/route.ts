import { after } from 'next/server';

import { attendance, closeEnded, getBooking, isOnBooking, windowOf } from '@/lib/bookings';
import { handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';
import { rest } from '@/lib/purpleume';
import { userOf } from '@/lib/session';

// GET /api/bookings/<id>: the booking's window and attendance, for its two
// people. The page asks every 15 seconds; after answering, rooms whose slot
// has ended are closed, so they close on time also where the cron job runs
// only once a day (Vercel Hobby).
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const userId = userOf(request);
    if (!userId) return json({ error: 'sign in first' }, 401);
    const booking = await getBooking(kv(), (await params).id);
    if (!booking || !isOnBooking(booking, userId)) return json({ error: 'no such booking' }, 404);
    const now = Date.now();
    after(() => closeEnded(kv(), rest(), Date.now()).catch((err) => console.error('close:', err)));
    return json({
      startsAt: booking.startsAt,
      endsAt: booking.endsAt,
      window: windowOf(booking, now),
      closed: booking.closedAt !== null,
      attendance: attendance(booking, now),
      now,
    });
  });
}
