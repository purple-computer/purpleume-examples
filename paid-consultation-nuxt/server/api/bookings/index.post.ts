// POST /api/bookings {"slotId": "...", "name": "..."}: holds the slot for the
// client and answers with the address of a Stripe Checkout page. The booking
// stays pending until Stripe's webhook says it was paid.
import { HOLD_MS } from '../../lib/rules';
import { holdsSlot, newId, newRoomName, type Booking } from '../../lib/store';
import { createCheckout } from '../../lib/stripe';

export default defineConsultationHandler(async (event) => {
  const client = clientId(event, true)!;
  await limit(event, client, 'book', 10, 600);
  closeEndedRoomsSoon(event);

  const body = ((await readBody(event).catch(() => null)) ?? {}) as Record<string, unknown>;
  const name = typeof body.name === 'string' ? body.name.trim().slice(0, 60) : '';
  if (!name) throw new HttpAnswer(400, 'Enter your name.');
  const stripe = useStripe(); // a missing key is reported before the slot is held

  const store = useStore();
  const now = Date.now();
  const found = (await store.slots(now)).find(({ slot }) => slot.id === body.slotId);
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
  const held = await store.hold(booking, now);
  if (held === 'missing') throw new HttpAnswer(404, 'This slot is not available.');
  if (held === 'taken') throw new HttpAnswer(409, 'Someone else has just booked this slot.');

  let session: { id: string; url: string };
  try {
    // The address Stripe sends the client back to: this site, as the platform's proxy reports it.
    const origin = getRequestURL(event, { xForwardedHost: true, xForwardedProto: true }).origin;
    session = await createCheckout(stripe, booking, origin, currency(), now);
  } catch (err) {
    await store.release(booking.id, null);
    throw err;
  }
  await store.setCheckout(booking.id, session.id, session.url);
  setResponseStatus(event, 201);
  return { bookingId: booking.id, checkoutUrl: session.url };
});
