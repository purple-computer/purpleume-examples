// POST /api/report: the visitor reports the person they are talking to. The
// server knows who that is from the match, so the browser sends nothing: it
// cannot report someone it was not paired with.
import { handle, json, limited, removeAndBan, store, visitor } from './_lib.js';

/** @param {Request} request */
export async function POST(request) {
  return handle(async () => {
    const { id } = visitor(request, false);
    if (!id) return json({ error: 'no match' }, 404);
    const slow = await limited(request, id, 'report', 5, 600);
    if (slow) return slow;

    const call = await store().call(id);
    if (!call) return json({ error: 'no match' }, 404);
    // Out of matching for a day (with their IP address when it is known), and
    // out of the room until their token expires.
    await removeAndBan(call.room, call.peer, call.peerIp);

    // A real service keeps reports in a database and reviews them. Here they
    // go to the log.
    console.log(JSON.stringify({ event: 'report', room: call.room, reporter: id, reported: call.peer }));
    return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });
  });
}
