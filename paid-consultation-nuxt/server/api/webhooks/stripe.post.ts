// POST /api/webhooks/stripe: events from Stripe. This is the only place where
// a booking becomes paid; the page Stripe sends the client back to only shows
// the status.
import { handleStripeWebhook } from '../../lib/stripe';

export default defineConsultationHandler(async (event) => {
  const secret = stripeWebhookSecret();
  if (!secret) throw new ConfigError('Set STRIPE_WEBHOOK_SECRET to receive Stripe webhooks (see the README).');
  // The exact text as received: readBody() would parse it, and the signature
  // covers the bytes.
  const rawBody = (await readRawBody(event, 'utf8')) ?? '';
  const result = await handleStripeWebhook(rawBody, getHeader(event, 'stripe-signature') ?? null, secret, useStore(), Date.now());
  setResponseStatus(event, result.status);
  return { received: result.status === 200 };
});
