// POST /api/report: the visitor reports the person they are talking to. The
// server knows who that is from the match, so the browser sends nothing: it
// cannot report someone it was not paired with.
import { ApiError } from '@purpleume/server';

import { handle, json, limited, purpleume, store, visitorOf } from '../lib/chat.server';
import { BAN_SECONDS } from '../lib/rules';
import type { Route } from './+types/api.report';

export async function action({ request }: Route.ActionArgs) {
  return handle(request, async () => {
    const visitor = visitorOf(request, false);
    if (!visitor) return json({ error: 'no match' }, 404);
    const slow = await limited(request, visitor.id, 'report', 5, 600);
    if (slow) return slow;

    const call = await store().call(visitor.id);
    if (!call) return json({ error: 'no match' }, 404);

    // Out of matching for a day, with their IP address when it is known. This
    // comes first, so that they stay out even if the request below fails.
    await store().ban(call.peer, call.peerIp, BAN_SECONDS);
    // Out of the room now, and kept out of it until their token expires.
    try {
      await purpleume().participants.remove(call.room, call.peer, { ban: true });
    } catch (err) {
      // not_found: they had already left.
      if (!(err instanceof ApiError && err.code === 'not_found')) throw err;
    }

    // A real service keeps reports in a database and reviews them. Here they
    // go to the log.
    console.log(JSON.stringify({ event: 'report', room: call.room, reporter: visitor.id, reported: call.peer }));
    return new Response(null, { status: 204 });
  });
}
