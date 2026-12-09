import { mint, pairingOf, type Profile } from '@/lib/exchange';
import { handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';
import { match } from '@/lib/matcher';
import { sessionOf } from '@/lib/session';

// POST /api/match: pairs the learner with a partner for their language pair,
// or keeps them waiting. The page asks about once a second while it waits.
export async function POST(request: Request) {
  return handle(async () => {
    const me = sessionOf<Profile>(request);
    if (!me) return json({ error: 'fill in your profile first' }, 401);
    const now = Date.now();
    const result = await match(kv(), me, now);
    if (result.status === 'banned') return json({ status: 'banned' }, 403);
    if (result.status === 'waiting') return json({ status: 'waiting' });
    return json({ status: 'matched', token: mint(result.session, me), ...pairingOf(result.session, me.id, now) });
  });
}
