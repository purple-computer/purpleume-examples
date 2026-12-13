// Stripe Checkout and its webhook. Server-side only.
import Stripe from 'stripe';

import { ConfigError } from './errors';
import type { ShowEvent } from './event';
import { CHECKOUT_EXPIRES_SECONDS } from './store';
import type { Store, Ticket } from './store';

/** Stripe events are remembered for a week, so that a repeated delivery is skipped. */
const EVENT_SECONDS = 7 * 24 * 3600;

let client: Stripe | undefined;

export function stripe(): Stripe {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) throw new ConfigError('Set STRIPE_SECRET_KEY (see .env.example).');
  if (client) return client;
  // STRIPE_API_BASE is for tests against a stand-in for Stripe only.
  const base = process.env.STRIPE_API_BASE ? new URL(process.env.STRIPE_API_BASE) : null;
  client = new Stripe(
    key,
    base ? { host: base.hostname, port: Number(base.port || (base.protocol === 'http:' ? 80 : 443)), protocol: base.protocol === 'http:' ? 'http' : 'https' } : {},
  );
  return client;
}

/** The part of the Stripe client that createCheckout uses: tests pass a stand-in. */
export type CheckoutApi = Pick<Stripe['checkout']['sessions'], 'create'>;

/**
 * A Checkout Session for one ticket. The ticket id goes in the metadata and
 * comes back in the webhook. The page Stripe sends the buyer back to only
 * shows the ticket's status: it does not confirm anything.
 */
export async function createCheckout(api: CheckoutApi, event: ShowEvent, ticket: Ticket, origin: string, now: number): Promise<{ id: string; url: string }> {
  const session = await api.create(
    {
      mode: 'payment',
      // Cards only: the payment is complete when Checkout finishes. Methods
      // that settle later would also need checkout.session.async_payment_succeeded.
      allowed_payment_method_types: ['card'],
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: event.currency,
            unit_amount: event.price,
            product_data: { name: `Ticket: ${event.title}` },
          },
        },
      ],
      client_reference_id: ticket.id,
      metadata: { ticketId: ticket.id },
      // The seat is held a little longer than this (HOLD_MS).
      expires_at: Math.floor(now / 1000) + CHECKOUT_EXPIRES_SECONDS,
      success_url: `${origin}/ticket/${ticket.id}`,
      cancel_url: `${origin}/`,
    },
    // Asking twice for the same ticket gives the same session.
    { idempotencyKey: `checkout-${ticket.id}` },
  );
  if (!session.url) throw new Error('Stripe returned a Checkout Session without a URL');
  return { id: session.id, url: session.url };
}

export type WebhookResult = { status: number; note: string };

/** Removes a refunded ticket's viewer from the room. */
export type RemoveViewer = (ticket: Ticket) => Promise<void>;

/**
 * Verifies a Stripe webhook delivery and applies it. `rawBody` is the exact
 * text of the request: the signature covers it, so it must not be parsed and
 * serialized again first.
 *
 * - checkout.session.completed with payment_status paid: the ticket is paid.
 *   This is the only place where a ticket becomes paid.
 * - checkout.session.expired: the seat is free again.
 * - charge.refunded with the whole amount refunded: the ticket is refunded and
 *   viewer is removed from the room with `removeViewer`.
 *
 * Deliveries can repeat: an event id that was already handled is skipped.
 * Other event types are accepted and ignored.
 */
export async function handleStripeWebhook(rawBody: string, signature: string | null, secret: string, store: Store, removeViewer: RemoveViewer): Promise<WebhookResult> {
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
    const ticketId = session.metadata?.ticketId;
    if (ticketId && session.payment_status === 'paid') {
      note = await store.markPaid(ticketId, session.id, idOf(session.payment_intent));
    }
  } else if (event.type === 'checkout.session.expired') {
    const session = event.data.object;
    const ticketId = session.metadata?.ticketId;
    if (ticketId) {
      await store.expire(ticketId, session.id);
      note = 'expired';
    }
  } else if (event.type === 'charge.refunded') {
    const charge = event.data.object;
    const pi = idOf(charge.payment_intent);
    // A partial refund keeps the ticket.
    if (pi && charge.refunded) {
      const ticket = await store.refund(pi);
      // If this fails, the event is not remembered and Stripe delivers it again.
      if (ticket) await removeViewer(ticket);
      note = ticket ? 'refunded' : 'no ticket';
    }
  }
  // Remembered after it was applied: if applying failed, Stripe delivers the
  // event again and it is applied then.
  await store.remember(key, EVENT_SECONDS);
  console.log(JSON.stringify({ event: event.type, id: event.id, result: note }));
  return { status: 200, note };
}

function idOf(value: string | { id: string } | null | undefined): string | null {
  if (!value) return null;
  return typeof value === 'string' ? value : value.id;
}
