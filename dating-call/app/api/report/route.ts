import { ApiError } from '@purpleume/server';

import { peerOf } from '@/lib/store';
import { callIdFrom, handle, json, limited, purpleume, requireUser, store } from '@/lib/server';

/** How long the two cannot call each other after a report. Your app may unmatch them for good. */
const BLOCK_SECONDS = 30 * 24 * 3600;

// POST /api/report { "id": "call-..." }: the user reports the person they are
// (or just were) in a call with. The server takes that person from the call,
// not from the browser, so nobody can report someone they did not talk to.
export async function POST(request: Request) {
  return handle(async () => {
    const me = await requireUser();
    if (me instanceof Response) return me;
    const slow = await limited(request, me.id, 'report', 5, 600);
    if (slow) return slow;
    const id = await callIdFrom(request);
    if (!id) return json({ error: 'no such call' }, 404);

    const call = await store().get(id);
    const peer = call && peerOf(call, me.id);
    if (!call || !peer) return json({ error: 'no such call' }, 404);

    // The two cannot call each other any more. This comes first, so that it
    // holds even if the request below fails.
    await store().block(me.id, peer, BLOCK_SECONDS);
    try {
      // Out of the room now, and kept out of it until their token expires.
      await purpleume().participants.remove(call.id, peer, { ban: true });
    } catch (err) {
      // not_found: they had already left.
      if (!(err instanceof ApiError && err.code === 'not_found')) throw err;
    } finally {
      // After the removal, so that their page hears "removed" from the room
      // before it hears "ended" from the server.
      await store().end(call.id, 'reported', me.id);
    }

    // A real service keeps reports in a database and reviews them. Here they
    // go to the log.
    console.log(JSON.stringify({ event: 'report', call: call.id, reporter: me.id, reported: peer }));
    return new Response(null, { status: 204 });
  });
}
