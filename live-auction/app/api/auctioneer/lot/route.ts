import { announce } from '@/lib/announce';
import { amountOf, cleanItem } from '@/lib/auction';
import { body, handle, json } from '@/lib/http';
import { personOf } from '@/lib/people';
import { store } from '@/lib/store';

// POST /api/auctioneer/lot { item, startPrice, increment }: opens the next lot.
export async function POST(request: Request) {
  return handle(async () => {
    if (personOf(request)?.role !== 'auctioneer') return json({ error: 'auctioneer only' }, 403);
    const input = await body(request);
    const item = cleanItem(input.item);
    const startPrice = amountOf(input.startPrice);
    const increment = amountOf(input.increment);
    if (!item || startPrice === null || increment === null) return json({ error: 'enter the item, a starting price and an increment' }, 400);
    const state = await store().openLot(item, startPrice, increment);
    if (!state) return json({ error: 'close the open lot first' }, 409);
    await announce(state);
    return json(state);
  });
}
