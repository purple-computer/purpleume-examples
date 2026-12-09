import { HOLD_MS } from '@/lib/rules';
import { clientId, closeEndedRoomsSoon, handle, json, limited, store } from '@/lib/server';
import { holdsSlot, newId, roomOf } from '@/lib/store';
import type { Booking } from '@/lib/store';
import { createCheckout, stripe } from '@/lib/stripe';

// POST /api/bookings {"slotId": "...", "name": "..."}: holds the slot for the
// client and answers with the address of a Stripe Checkout page. The booking
// stays pending until Stripe's webhook says it was paid.
export async function POST(request: Request) {
  return handle(async () => {
    const client = (await clientId(true))!;
    const slow = await limited(request, client, 'book', 10, 600);
    if (slow) return slow;
    closeEndedRoomsSoon();

    const body = await request.json().catch(() => ({}));
    const name = typeof body.name === 'string' ? body.name.trim().slice(0, 60) : '';
    if (!name) return json({ error: 'Enter your name.' }, 400);
    stripe(); // a missing key is reported before the slot is held

    const now = Date.now();
    const found = (await store().slots(now)).find(({ slot }) => slot.id === body.slotId);
    if (!found || found.slot.start <= now) return json({ error: 'This slot is not available.' }, 404);
    if (holdsSlot(found.booking, now)) return json({ error: 'Someone else has just booked this slot.' }, 409);

    const id = newId();
    const booking: Booking = {
      id,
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
      room: roomOf(id),
      closed: false,
    };
    const held = await store().hold(booking, now);
    if (held === 'missing') return json({ error: 'This slot is not available.' }, 404);
    if (held === 'taken') return json({ error: 'Someone else has just booked this slot.' }, 409);

    let session: { id: string; url: string };
    try {
      session = await createCheckout(booking, new URL(request.url).origin, now);
    } catch (err) {
      await store().release(booking.id, null);
      throw err;
    }
    await store().setCheckout(booking.id, session.id, session.url);
    return json({ bookingId: booking.id, checkoutUrl: session.url }, 201);
  });
}
