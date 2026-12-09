// POST /api/vote {"key"}: one upvote per identity for a question on stage.
// The count lives on the server and goes to everyone on the topic "votes".
import { handle, identityOf, json, notFound, rest, roomName, sessionOf, stage, vote } from './_lib.js';
import { kv } from './_kv.js';

export async function POST(request) {
  return handle(async () => {
    const session = sessionOf(request);
    if (!session) return json({ error: 'join first' }, 401);
    const body = await request.json().catch(() => null);
    const key = typeof body?.key === 'string' ? body.key : '';
    if (!(await stage(kv())).some((q) => q.key === key)) return json({ error: 'no such question on stage' }, 404);

    const votes = await vote(kv(), key, identityOf(session));
    if (votes === null) return json({ error: 'you voted for this question already' }, 409);
    try {
      await rest().rooms.sendMessage(roomName(), { topic: 'votes', payload: JSON.stringify({ key, votes }) });
    } catch (err) {
      if (!notFound(err)) throw err;
    }
    return json({ key, votes });
  });
}
