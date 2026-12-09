import { mint, type Profile } from '@/lib/exchange';
import { handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';
import { sessionOfLearner } from '@/lib/matcher';
import { sessionOf } from '@/lib/session';

// POST /api/token: a new token for the learner's current session, for the
// SDK's getToken when it reconnects. None once the session is over.
export async function POST(request: Request) {
  return handle(async () => {
    const me = sessionOf<Profile>(request);
    if (!me) return json({ error: 'fill in your profile first' }, 401);
    const s = await sessionOfLearner(kv(), me.id);
    if (!s || s.endAt <= Date.now()) return json({ error: 'no session' }, 404);
    return json({ token: mint(s, me) });
  });
}
