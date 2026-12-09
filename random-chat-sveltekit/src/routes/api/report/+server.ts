// POST /api/report: the visitor reports the person they are talking to. The
// server knows who that is from the match, so the browser sends nothing: it
// cannot report someone it was not paired with.
import { removeAndBan } from '#lib/server/moderation.ts';
import { answer, HttpAnswer, limit, purpleume, store, visitorId } from '#lib/server/random-chat.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = (event) =>
  answer(async () => {
    const id = visitorId(event, false);
    if (!id) throw new HttpAnswer(404, 'no match');
    await limit(event, id, 'report', 5, 600);

    const s = store();
    const call = await s.call(id);
    if (!call) throw new HttpAnswer(404, 'no match');

    // Out of matching for a day (with their IP address when it is known), and
    // out of the room now.
    await removeAndBan(s, purpleume(), call.room, call.peer, call.peerIp);

    // A real service keeps reports in a database and reviews them. Here they
    // go to the log.
    console.log(JSON.stringify({ event: 'report', room: call.room, reporter: id, reported: call.peer }));
    return null;
  });
