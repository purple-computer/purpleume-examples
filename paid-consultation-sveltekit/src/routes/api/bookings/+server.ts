// POST /api/bookings {"slotId": "...", "name": "..."}: holds the slot for the
// client and answers with the address of a Stripe Checkout page. The booking
// stays pending until Stripe's webhook says it was paid.
import { HttpAnswer, answer, bodyOf, clientId, currency, limit, store, stripe } from '#lib/server/consultation.ts';
import { HOLD_MS } from '#lib/server/rules.ts';
import { holdsSlot, newId, newRoomName, type Booking } from '#lib/server/store.ts';
import { createCheckout } from '#lib/server/stripe.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = (event) =>
  answer(async () => {
    const client = clientId(event.cookies, true)!;
    await limit(event, client, 'book', 10, 600);

    const body = await bodyOf(event.request);
    const name = typeof body.name === 'string' ? body.name.trim().slice(0, 60) : '';
    if (!name) throw new HttpAnswer(400, 'Enter your name.');
    const checkout = stripe(); // a missing key is reported before the slot is held

    const s = store();
    const now = Date.now();
    const found = (await s.slots(now)).find(({ slot }) => slot.id === body.slotId);
    if (!found || found.slot.start <= now) throw new HttpAnswer(404, 'This slot is not available.');
    if (holdsSlot(found.booking, now)) throw new HttpAnswer(409, 'Someone else has just booked this slot.');

    const booking: Booking = {
      id: newId(),
      slotId: found.slot.id,
      start: found.slot.start,
      end: found.slot.end,
      price: found.slot.price,
      status: 'pending',
      clientId: client,
      clientName: name,
      holdUntil: now + HOLD_MS,
      checkoutSessionId: null,
      checkoutUrl: null,
      room: newRoomName(),
      closed: false,
    };
    const held = await s.hold(booking, now);
    if (held === 'missing') throw new HttpAnswer(404, 'This slot is not available.');
    if (held === 'taken') throw new HttpAnswer(409, 'Someone else has just booked this slot.');

    let session: { id: string; url: string };
    try {
      // The address Stripe sends the client back to: this site. Behind a
      // proxy, adapter-node needs ORIGIN (or PROTOCOL_HEADER and HOST_HEADER) for it.
      session = await createCheckout(checkout, booking, event.url.origin, currency(), now);
    } catch (err) {
      await s.release(booking.id, null);
      throw err;
    }
    await s.setCheckout(booking.id, session.id, session.url);
    return { status: 201, body: { bookingId: booking.id, checkoutUrl: session.url } };
  });
