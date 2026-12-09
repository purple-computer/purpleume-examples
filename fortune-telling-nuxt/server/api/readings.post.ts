import { MINUTE_CHOICES } from '../lib/billing';
import { newId, roomOf } from '../lib/store';
import type { Reading } from '../lib/store';
import { createCheckout } from '../lib/stripe';

// POST /api/readings {"minutes": 10|20|30, "name": "..."}: starts a reading
// and answers with the address of a Stripe Checkout page, where the client
// puts a hold on their card for those minutes. The reading stays pending
// until Stripe's webhook says the hold is in place.
export default defineFortuneHandler(async (event) => {
  const client = clientId(event, true);
  const slow = await limited(event, client, 'start', 10, 600);
  if (slow) return answer(event, slow);

  const body = (await readBody<{ name?: unknown; minutes?: unknown }>(event).catch(() => null)) ?? {};
  const name = typeof body.name === 'string' ? body.name.trim().slice(0, 60) : '';
  if (!name) return answer(event, { status: 400, body: { error: 'Enter your name.' } });
  const minutes = MINUTE_CHOICES.find((m) => m === body.minutes);
  if (!minutes) return answer(event, { status: 400, body: { error: `Choose ${MINUTE_CHOICES.join(', ')} minutes.` } });
  const price = pricePerMinute();
  const stripe = useStripe(); // a missing key is reported before anything is saved

  const now = Date.now();
  const store = useStore();
  if ((await store.readerAvailableUntil()) <= now) return answer(event, { status: 409, body: { error: 'The reader is not available right now.' } });

  const id = newId();
  const reading: Reading = {
    id,
    room: roomOf(id),
    clientId: client,
    clientName: name,
    maxMinutes: minutes,
    pricePerMinute: price,
    currency: currency(),
    status: 'pending',
    createdAt: now,
    checkoutSessionId: null,
    checkoutUrl: null,
    paymentIntentId: null,
    authorizedAt: null,
    endedAt: null,
    endReason: null,
    billedMinutes: null,
    amount: null,
  };
  await store.create(reading);
  const session = await createCheckout(stripe, reading, getRequestURL(event).origin, now);
  await store.setCheckout(id, session.id, session.url);
  return answer(event, { status: 201, body: { readingId: id, checkoutUrl: session.url } });
});
