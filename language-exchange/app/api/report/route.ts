import { BAN_SECONDS, identityOf, type Profile } from '@/lib/exchange';
import { handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';
import { ban, sessionOfLearner } from '@/lib/matcher';
import { notFound, rest } from '@/lib/purpleume';
import { sessionOf } from '@/lib/session';

// POST /api/report: the learner reports their partner. The server knows who
// that is from the session, so the browser sends nothing.
export async function POST(request: Request) {
  return handle(async () => {
    const me = sessionOf<Profile>(request);
    if (!me) return json({ error: 'fill in your profile first' }, 401);
    const s = await sessionOfLearner(kv(), me.id);
    if (!s) return json({ error: 'no session' }, 404);
    const partner = s.a.id === me.id ? s.b : s.a;

    // Out of the matcher for a day first, so it holds even if the call below fails.
    await ban(kv(), partner.id, BAN_SECONDS);
    try {
      // Out of the room now, and kept out of it while their token is valid.
      await rest().participants.remove(s.room, identityOf(partner.id), { ban: true });
    } catch (err) {
      if (!notFound(err)) throw err;
    }
    // A real service keeps reports in a database and reviews them.
    console.log(JSON.stringify({ event: 'report', room: s.room, reporter: identityOf(me.id), reported: identityOf(partner.id) }));
    return new Response(null, { status: 204 });
  });
}
