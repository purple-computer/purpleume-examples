// GET /api/bookings/<id>?as=client|consultant: the booking's status. The
// pages ask every few seconds: the client's page to see the payment arrive
// from the webhook, both pages to know when the consultation can start and
// when it is over.
import { answer, bookingFor, closeEndedRoomsSoon, limit } from '#lib/server/consultation.ts';
import { bookingView } from '#lib/server/views.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = (event) =>
  answer(async () => {
    await limit(event, null, 'status', 120, 60);
    await closeEndedRoomsSoon();
    const { booking, role } = await bookingFor(event);
    return { body: bookingView(booking, role, Date.now()) };
  });
