import { handleStripeWebhook } from '../../lib/stripe';

// POST /api/webhooks/stripe: events from Stripe. This is the only place where
// a reading becomes authorized; the page Stripe sends the client back to only
// shows the status.
export default defineFortuneHandler(async (event) => {
  const secret = setting('stripeWebhookSecret', 'STRIPE_WEBHOOK_SECRET');
  if (!secret) {
    console.error('Set STRIPE_WEBHOOK_SECRET to receive Stripe webhooks (see the README).');
    return answer(event, { status: 500, body: { received: false } });
  }
  // The signature covers the exact text, so read the raw body, not readBody().
  const raw = (await readRawBody(event, 'utf8')) ?? '';
  const result = await handleStripeWebhook(raw, getRequestHeader(event, 'stripe-signature') ?? null, secret, useStore(), Date.now());
  return answer(event, { status: result.status, body: { received: result.status === 200 } });
});
