import { handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';
import { removeFromLive } from '@/lib/server';
import { handleStripeWebhook } from '@/lib/stripe';

// POST /api/webhooks/stripe: customer.subscription.created, .updated and
// .deleted. This is the only place where a member's access changes.
export async function POST(request: Request) {
  return handle(async () => {
    const secret = process.env.STRIPE_WEBHOOK_SECRET;
    if (!secret) {
      console.error('Set STRIPE_WEBHOOK_SECRET to receive Stripe webhooks (see the README).');
      return json({ error: 'webhooks are not set up' }, 500);
    }
    // The signature covers the exact text, so do not use request.json().
    const result = await handleStripeWebhook(await request.text(), request.headers.get('stripe-signature'), secret, kv(), removeFromLive);
    return json({ received: result.status === 200 }, result.status);
  });
}
