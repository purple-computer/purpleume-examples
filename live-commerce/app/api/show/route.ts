import { handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';
import { notFound, rest } from '@/lib/purpleume';
import { sessionOf } from '@/lib/session';
import { cardOf, currentCard, roomName, setCurrent, type Session } from '@/lib/shop';

// GET /api/show: the product on screen now, for a viewer who arrives late.
export async function GET(request: Request) {
  return handle(async () => {
    if (!sessionOf<Session>(request)) return json({ error: 'join first' }, 401);
    return json({ card: await currentCard(kv()) });
  });
}

// POST /api/show {"productId"}: the host's Show now. The card is made here
// from the catalog, so the price and stock come from your data, and sent to
// everyone in the room as a message from the server.
export async function POST(request: Request) {
  return handle(async () => {
    const session = sessionOf<Session>(request);
    if (!session) return json({ error: 'join first' }, 401);
    if (session.role !== 'host') return json({ error: 'only the host shows products' }, 403);
    const body = (await request.json().catch(() => null)) as { productId?: unknown } | null;

    // purpleume:excerpt start
    const card = await cardOf(kv(), typeof body?.productId === 'string' ? body.productId : '');
    if (!card) return json({ error: 'no such product' }, 404);
    await setCurrent(kv(), card.id);
    try {
      // To everyone in the room (no `to`). Messages from your server arrive
      // without `from`, which is how viewers tell them from a comment.
      await rest().rooms.sendMessage(roomName(), {
        topic: 'product',
        payload: JSON.stringify(card),
      });
    } catch (err) {
      // not_found: the room is not open yet. Viewers who join read GET /api/show.
      if (!notFound(err)) throw err;
    }
    return json({ card });
    // purpleume:excerpt end
  });
}
