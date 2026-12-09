import { announce } from '@/lib/announce';
import { amountOf } from '@/lib/auction';
import { body, handle, json } from '@/lib/http';
import { personOf } from '@/lib/people';
import { store } from '@/lib/store';

// POST /api/bid { amount }: a registered bidder bids. The server checks the
// bid against the open lot in one atomic step, and announces only accepted
// bids to the room.
export async function POST(request: Request) {
  return handle(async () => {
    // purpleume:excerpt start
    const person = personOf(request);
    if (person?.role !== 'bidder') return json({ error: 'register as a bidder first' }, 401);
    const amount = amountOf((await body(request)).amount);
    if (amount === null) return json({ error: 'bid a whole amount' }, 400);

    const result = await store().placeBid({ amount, bidder: person.identity, name: person.name, at: Date.now() });
    if (!result.ok) {
      return json(result.reason === 'too_low' ? { error: 'outbid', minimum: result.minimum } : { error: 'no lot is open' }, 409);
    }
    // Every page in the room shows the new leading bid. The message carries
    // `seq`, so a page that missed one loads GET /api/lot instead.
    await announce(result.state);
    return json(result.state);
    // purpleume:excerpt end
  });
}
