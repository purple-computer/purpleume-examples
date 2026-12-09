import { BAN_SECONDS } from '@/lib/rules';
import { notFound, rest } from '@/lib/purpleume';
import { handle, json, limited, store, visitor } from '@/lib/server';

// POST /api/report: the visitor reports the stranger they are talking to. The
// server knows who that is from the match, so the browser sends nothing: it
// cannot report someone it was not paired with.
export async function POST(request: Request) {
  return handle(async () => {
    const v = visitor(request, false);
    if (!v) return json({ error: 'no match' }, 404);
    const slow = await limited(request, v.id, 'report', 5, 600);
    if (slow) return slow;

    const call = await store().call(v.id);
    if (!call) return json({ error: 'no match' }, 404);

    // Out of matching for a day, by device and by IP address when it is
    // known. This comes first, so that they stay out even if the request
    // below fails.
    await store().ban(call.peer, call.peerIp, BAN_SECONDS);
    // Out of the room now, and kept out of it until their token expires.
    try {
      await rest().participants.remove(call.room, call.peer, { ban: true });
    } catch (err) {
      // not_found: they had already left.
      if (!notFound(err)) throw err;
    }
    // A real service keeps reports in a database and reviews them. Here they
    // go to the log.
    console.log(JSON.stringify({ event: 'report', room: call.room, reporter: v.id, reported: call.peer }));
    return new Response(null, { status: 204 });
  });
}
