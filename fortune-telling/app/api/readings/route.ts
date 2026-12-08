import { MINUTE_CHOICES } from '@/lib/billing';
import { clientId, handle, json, limited, pricePerMinute, store } from '@/lib/server';
import { newId, roomOf } from '@/lib/store';
import type { Reading } from '@/lib/store';
import { createCheckout, currency, stripe } from '@/lib/stripe';

// POST /api/readings {"minutes": 10|20|30, "name": "..."}: starts a reading
// and answers with the address of a Stripe Checkout page, where the client
// puts a hold on their card for those minutes. The reading stays pending
// until Stripe's webhook says the hold is in place.
export async function POST(request: Request) {
  return handle(async () => {
    const client = (await clientId(true))!;
    const slow = await limited(request, client, 'start', 10, 600);
    if (slow) return slow;

    const body = await request.json().catch(() => ({}));
    const name = typeof body.name === 'string' ? body.name.trim().slice(0, 60) : '';
    if (!name) return json({ error: 'Enter your name.' }, 400);
    if (!(MINUTE_CHOICES as readonly number[]).includes(body.minutes)) return json({ error: `Choose ${MINUTE_CHOICES.join(', ')} minutes.` }, 400);
    const price = pricePerMinute();
    const s = stripe(); // a missing key is reported before anything is saved

    const now = Date.now();
    if ((await store().readerAvailableUntil()) <= now) return json({ error: 'The reader is not available right now.' }, 409);

    const id = newId();
    const reading: Reading = {
      id,
      room: roomOf(id),
      clientId: client,
      clientName: name,
      maxMinutes: body.minutes,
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
    await store().create(reading);
    const session = await createCheckout(s, reading, new URL(request.url).origin, now);
    await store().setCheckout(id, session.id, session.url);
    return json({ readingId: id, checkoutUrl: session.url }, 201);
  });
}
