// Stripe Checkout and its webhook.
import Stripe from 'stripe';

import { CHECKOUT_EXPIRES_SECONDS } from './bookings.mjs';

/**
 * A Checkout Session for one booking. The booking id goes in the metadata and
 * comes back in the webhook. The success page only shows the status: it does
 * not confirm anything.
 */
export async function createCheckout(stripe, booking, { origin, currency, now }) {
  const minutes = Math.round((booking.end - booking.start) / 60_000);
  const session = await stripe.checkout.sessions.create(
    {
      mode: 'payment',
      // Cards only: the payment is complete when Checkout finishes. Methods
      // that settle later would also need checkout.session.async_payment_succeeded.
      allowed_payment_method_types: ['card'],
      line_items: [
        {
          quantity: 1,
          price_data: { currency, unit_amount: booking.price, product_data: { name: `Video consultation, ${minutes} minutes` } },
        },
      ],
      client_reference_id: booking.id,
      metadata: { bookingId: booking.id },
      // The slot is held a little longer than this (HOLD_MS).
      expires_at: Math.floor(now / 1000) + CHECKOUT_EXPIRES_SECONDS,
      success_url: `${origin}/booking/${booking.id}`,
      cancel_url: `${origin}/booking/${booking.id}`,
    },
    // Asking twice for the same booking gives the same session.
    { idempotencyKey: `checkout-${booking.id}` },
  );
  if (!session.url) throw new Error('Stripe returned a Checkout Session without a URL');
  return { id: session.id, url: session.url };
}

/**
 * Verifies a Stripe webhook delivery and applies it. `rawBody` is the exact
 * bytes of the request: the signature covers them. Only a verified
 * checkout.session.completed with payment_status paid makes a booking paid; a
 * repeated event id is skipped; other event types are accepted and ignored.
 */
export function handleStripeWebhook(rawBody, signature, secret, bookings, now) {
  let event;
  try {
    // Static: verifying needs the webhook secret only, not the API key.
    event = Stripe.webhooks.constructEvent(rawBody, signature ?? '', secret);
  } catch (err) {
    if (err instanceof Stripe.errors.StripeSignatureVerificationError) return { status: 400, note: 'bad signature' };
    throw err;
  }
  if (!bookings.firstTime(event.id, now)) return { status: 200, note: 'duplicate' };

  let note = 'ignored';
  try {
    const session = event.data.object;
    const bookingId = session.metadata?.bookingId;
    if (event.type === 'checkout.session.completed' && bookingId && session.payment_status === 'paid') {
      note = bookings.markPaid(bookingId, session.id, now);
      // Someone else owns the slot. Cannot happen while the hold outlasts the
      // Checkout Session; if it does, refund the payment.
      if (note === 'conflict') console.error(JSON.stringify({ event: 'paid_for_taken_slot', booking: bookingId, session: session.id }));
    } else if (event.type === 'checkout.session.expired' && bookingId) {
      bookings.release(bookingId, session.id);
      note = 'released';
    }
  } catch (err) {
    // Not applied: forget the id, so that Stripe's next delivery is applied.
    bookings.forget(event.id);
    throw err;
  }
  console.log(JSON.stringify({ event: event.type, id: event.id, result: note }));
  return { status: 200, note };
}
