import { handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';
import { notFound, rest } from '@/lib/purpleume';
import { sessionOf } from '@/lib/session';
import { currentCard, identityOf, order, roomName, type Session } from '@/lib/shop';

// POST /api/buy {"productId"}: Buy on the card. This demo takes the order at
// once; in your app, create the checkout here (Stripe Checkout, your cart)
// and run the part after `order()` from the payment's webhook instead.
export async function POST(request: Request) {
  return handle(async () => {
    const session = sessionOf<Session>(request);
    if (!session) return json({ error: 'join first' }, 401);
    const body = (await request.json().catch(() => null)) as { productId?: unknown } | null;
    const productId = typeof body?.productId === 'string' ? body.productId : '';
    // Only the product on screen can be bought from the stream.
    if ((await currentCard(kv()))?.id !== productId) return json({ error: 'this product is not on the show any more' }, 409);

    const result = await order(kv(), productId, identityOf(session));
    if (result === 'not_found') return json({ error: 'no such product' }, 404);
    if (result === 'sold_out') return json({ error: 'sold out' }, 409);

    // The new sold count and stock, on everyone's card.
    try {
      await rest().rooms.sendMessage(roomName(), { topic: 'product', payload: JSON.stringify(result.card) });
    } catch (err) {
      if (!notFound(err)) throw err;
    }
    return json({ order: result.order, card: result.card });
  });
}
