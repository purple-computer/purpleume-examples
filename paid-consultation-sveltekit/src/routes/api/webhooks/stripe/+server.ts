// POST /api/webhooks/stripe: events from Stripe. This is the only place where
// a booking becomes paid; the page Stripe sends the client back to only shows
// the status.
import { ConfigError, answer, store, stripeWebhookSecret } from '#lib/server/consultation.ts';
import { handleStripeWebhook } from '#lib/server/stripe.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = ({ request }) =>
  answer(async () => {
    const secret = stripeWebhookSecret();
    if (!secret) throw new ConfigError('Set STRIPE_WEBHOOK_SECRET to receive Stripe webhooks (see the README).');
    // The exact bytes as received: request.json() would parse them, and the
    // signature covers the bytes.
    const rawBody = Buffer.from(await request.arrayBuffer());
    const result = await handleStripeWebhook(rawBody, request.headers.get('stripe-signature'), secret, store(), Date.now());
    return { status: result.status, body: { received: result.status === 200 } };
  });
