import { onSale } from '@/lib/event';
import { clientIp, handle, json, limited, showEvent, store } from '@/lib/server';
import { newTicket } from '@/lib/store';
import { createCheckout, stripe } from '@/lib/stripe';

// POST /api/checkout: holds a seat with a new pending ticket and answers the
// Stripe Checkout URL. The ticket becomes paid only in the Stripe webhook.
export async function POST(request: Request) {
  return handle(async () => {
    const slow = await limited(request, clientIp(request) || 'local', 'checkout', 10, 600);
    if (slow) return slow;

    const event = showEvent();
    const now = Date.now();
    if (!onSale(event, now)) return json({ error: 'the show is over' }, 410);

    const ticket = newTicket(now);
    if ((await store().reserve(ticket, event.capacity, now)) === 'sold_out') return json({ error: 'sold out' }, 409);

    const session = await createCheckout(stripe().checkout.sessions, event, ticket, new URL(request.url).origin, now);
    await store().setCheckout(ticket.id, session.id);
    return json({ url: session.url });
  });
}
