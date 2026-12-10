// Stripe Checkout and its webhook. Server-side only.
import Stripe from 'stripe';

import { ConfigError } from './errors.js';
import { CHECKOUT_EXPIRES_SECONDS } from './rules.js';
import type { Booking, Store } from './store.js';

/** Stripe events are remembered for a week, so that a repeated delivery is skipped. */
const EVENT_SECONDS = 7 * 24 * 3600;

let client: Stripe | undefined;

export function stripe(): Stripe {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) throw new ConfigError('Set STRIPE_SECRET_KEY (see .env.example).');
  if (client) return client;
  // STRIPE_API_BASE is for tests against a stand-in for Stripe only (see the README).
  const base = process.env.STRIPE_API_BASE ? new URL(process.env.STRIPE_API_BASE) : null;
  client = new Stripe(
    key,
    base ? { host: base.hostname, port: Number(base.port || (base.protocol === 'http:' ? 80 : 443)), protocol: base.protocol === 'http:' ? 'http' : 'https' } : {},
  );
  return client;
}

export function currency(): string {
  return (process.env.CURRENCY || 'usd').toLowerCase();
}

/**
 * A Checkout Session for one booking. The booking id goes in the metadata,
 * and comes back in the webhook. Stripe sends the browser back to this
 * server's /return page, which only offers the way back to the app: it does
 * not confirm anything.
 */
export async function createCheckout(booking: Booking, origin: string, now: number): Promise<{ id: string; url: string }> {
  const minutes = Math.round((booking.end - booking.start) / 60_000);
  const session = await stripe().checkout.sessions.create(
    {
      mode: 'payment',
      // Cards only: the payment is complete when Checkout finishes. Methods
      // that settle later (bank debits, vouchers) would also need the
      // checkout.session.async_payment_succeeded event.
      allowed_payment_method_types: ['card'],
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: currency(),
            unit_amount: booking.price,
            product_data: { name: `Video consultation, ${minutes} minutes` },
          },
        },
      ],
      client_reference_id: booking.id,
      metadata: { bookingId: booking.id },
      // The slot is held a little longer than this (HOLD_MS).
      expires_at: Math.floor(now / 1000) + CHECKOUT_EXPIRES_SECONDS,
      success_url: `${origin}/return?booking=${booking.id}`,
      cancel_url: `${origin}/return?booking=${booking.id}`,
    },
    // Asking twice for the same booking gives the same session.
    { idempotencyKey: `checkout-${booking.id}` },
  );
  if (!session.url) throw new Error('Stripe returned a Checkout Session without a URL');
  return { id: session.id, url: session.url };
}

export type WebhookResult = { status: number; note: string };

/**
 * Verifies a Stripe webhook delivery and applies it. `rawBody` is the exact
 * text of the request: the signature covers it, so it must not be parsed and
 * serialized again first.
 *
 * Only a verified `checkout.session.completed` with `payment_status: paid`
 * makes a booking paid. Deliveries can repeat: an event id that was already
 * handled is skipped (and handling twice would change nothing anyway). Event
 * types this application does not use are accepted and ignored.
 */
export async function handleStripeWebhook(rawBody: string, signature: string | null, secret: string, store: Store, now: number): Promise<WebhookResult> {
  let event: Stripe.Event;
  try {
    // Static: verifying needs the webhook secret only, not the API key.
    event = Stripe.webhooks.constructEvent(rawBody, signature ?? '', secret);
  } catch (err) {
    if (err instanceof Stripe.errors.StripeSignatureVerificationError) return { status: 400, note: 'bad signature' };
    throw err;
  }

  const key = `stripe:${event.id}`;
  if (await store.seen(key)) return { status: 200, note: 'duplicate' };

  let note = 'ignored';
  if (event.type === 'checkout.session.completed') {
    const session = event.data.object;
    const bookingId = session.metadata?.bookingId;
    if (bookingId && session.payment_status === 'paid') {
      note = await store.markPaid(bookingId, session.id, now);
      if (note === 'conflict') {
        // Someone else owns the slot. This cannot happen while the hold
        // outlasts the Checkout Session; if it does, refund the payment.
        console.error(JSON.stringify({ event: 'paid_for_taken_slot', booking: bookingId, session: session.id }));
      }
    }
  } else if (event.type === 'checkout.session.expired') {
    const session = event.data.object;
    const bookingId = session.metadata?.bookingId;
    if (bookingId) {
      await store.release(bookingId, session.id);
      note = 'released';
    }
  }
  // Remembered after it was applied: if applying failed, Stripe delivers the
  // event again and it is applied then.
  await store.remember(key, EVENT_SECONDS);
  console.log(JSON.stringify({ event: event.type, id: event.id, result: note }));
  return { status: 200, note };
}
