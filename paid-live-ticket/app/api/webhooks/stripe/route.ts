import { handle, json, removeViewer, store } from '@/lib/server';
import { handleStripeWebhook } from '@/lib/stripe';

// POST /api/webhooks/stripe: events from Stripe. This is the only place where
// a ticket becomes paid; the page Stripe sends the buyer back to only shows
// the status.
export async function POST(request: Request) {
  return handle(async () => {
    const secret = process.env.STRIPE_WEBHOOK_SECRET;
    if (!secret) {
      console.error('Set STRIPE_WEBHOOK_SECRET to receive Stripe webhooks (see the README).');
      return new Response(null, { status: 500 });
    }
    // The signature covers the exact text, so do not use request.json().
    const result = await handleStripeWebhook(await request.text(), request.headers.get('stripe-signature'), secret, store(), removeViewer);
    return json({ received: result.status === 200 }, result.status);
  });
}
