import { announce } from '@/lib/announce';
import { handle, json } from '@/lib/http';
import { personOf } from '@/lib/people';
import { store } from '@/lib/store';

// POST /api/auctioneer/close: "Sold!" (or unsold without bids). Bids that
// arrive after this are refused.
export async function POST(request: Request) {
  return handle(async () => {
    if (personOf(request)?.role !== 'auctioneer') return json({ error: 'auctioneer only' }, 403);
    const state = await store().closeLot();
    if (!state) return json({ error: 'no lot is open' }, 409);
    await announce(state);
    return json(state);
  });
}
