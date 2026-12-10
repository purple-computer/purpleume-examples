// Stripe: a hold on the client's card before the reading, and a charge for
// the minutes after it. Server-side only.
import Stripe from 'stripe';

import { ConfigError } from './errors.js';
import type { Reading, Store } from './store.js';

/** Stripe events are remembered for a week, so that a repeated delivery is skipped. */
const EVENT_SECONDS = 7 * 24 * 3600;
/** The Checkout Session expires after 30 minutes, the shortest Stripe allows. */
export const CHECKOUT_EXPIRES_SECONDS = 30 * 60;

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
 * A Checkout Session that puts a hold on the client's card for the most the
 * reading can cost (its minutes times the price), without charging it yet
 * (`capture_method: manual`). After the reading the server charges only the
 * minutes that were used, and releases the rest.
 */
export async function createCheckout(s: Stripe, reading: Reading, origin: string, now: number): Promise<{ id: string; url: string }> {
  const session = await s.checkout.sessions.create(
    {
      mode: 'payment',
      // Cards only: a hold on a card is in place when Checkout finishes.
      allowed_payment_method_types: ['card'],
      line_items: [
        {
          quantity: reading.maxMinutes,
          price_data: {
            currency: reading.currency,
            unit_amount: reading.pricePerMinute,
            product_data: { name: 'Video reading, per minute (only the minutes used are charged)' },
          },
        },
      ],
      payment_intent_data: {
        capture_method: 'manual',
        // Comes back in the webhook, with the PaymentIntent.
        metadata: { readingId: reading.id },
      },
      client_reference_id: reading.id,
      metadata: { readingId: reading.id },
      expires_at: Math.floor(now / 1000) + CHECKOUT_EXPIRES_SECONDS,
      // This server's /return page, which only offers the way back to the
      // app: the webhook decides whether the hold is in place.
      success_url: `${origin}/return?reading=${reading.id}`,
      cancel_url: `${origin}/return?reading=${reading.id}`,
    },
    // Asking twice for the same reading gives the same session.
    { idempotencyKey: `checkout-${reading.id}` },
  );
  if (!session.url) throw new Error('Stripe returned a Checkout Session without a URL');
  return { id: session.id, url: session.url };
}

/**
 * Charges the minutes of an ended reading, or releases the hold when there
 * is nothing to charge. The idempotency key makes a retry after a network
 * error safe: Stripe answers it with the first result.
 */
export async function settlePayment(s: Stripe, reading: Reading, amount: number): Promise<'charged' | 'released'> {
  if (!reading.paymentIntentId) throw new Error(`reading ${reading.id} has no PaymentIntent`);
  if (amount > 0) {
    await s.paymentIntents.capture(reading.paymentIntentId, { amount_to_capture: amount }, { idempotencyKey: `capture-${reading.id}` });
    return 'charged';
  }
  await s.paymentIntents.cancel(reading.paymentIntentId, {}, { idempotencyKey: `cancel-${reading.id}` });
  return 'released';
}

export type WebhookResult = { status: number; note: string };

/**
 * Verifies a Stripe webhook delivery on the exact text of its body and
 * applies it.
 *
 * Only a verified `payment_intent.amount_capturable_updated` for the
 * reading's own hold, of the full amount in the reading's currency, makes a
 * reading authorized: Stripe sends it when the card was authorized and the
 * PaymentIntent waits to be captured. `checkout.session.expired` marks an
 * unpaid reading expired. A repeated event id is skipped; other event types
 * are accepted and ignored.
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
  if (event.type === 'payment_intent.amount_capturable_updated') {
    const intent = event.data.object;
    const readingId = intent.metadata?.readingId;
    const reading = readingId ? await store.reading(readingId) : null;
    if (!reading) {
      note = 'missing';
    } else if (
      intent.status !== 'requires_capture' ||
      intent.currency !== reading.currency ||
      intent.amount_capturable < reading.maxMinutes * reading.pricePerMinute
    ) {
      note = 'not_authorized';
      console.error(JSON.stringify({ event: 'hold_does_not_match', reading: reading.id, intent: intent.id }));
    } else {
      note = await store.authorize(reading.id, intent.id, now);
    }
  } else if (event.type === 'checkout.session.expired') {
    const session = event.data.object;
    const readingId = session.metadata?.readingId;
    if (readingId) {
      await store.expire(readingId, session.id);
      note = 'expired';
    }
  }
  // Remembered after it was applied: if applying failed, Stripe delivers the
  // event again and it is applied then.
  await store.remember(key, EVENT_SECONDS);
  console.log(JSON.stringify({ event: event.type, id: event.id, result: note }));
  return { status: 200, note };
}
