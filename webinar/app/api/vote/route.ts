import { handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';
import { notFound, rest } from '@/lib/purpleume';
import { identityOf } from '@/lib/roles';
import { sessionOf } from '@/lib/session';
import { roomName, stage, vote, type Session } from '@/lib/webinar';

// POST /api/vote {"key"}: one upvote per identity for a question on stage.
// The count lives on the server and goes to everyone on the topic "votes".
export async function POST(request: Request) {
  return handle(async () => {
    const session = sessionOf<Session>(request);
    if (!session) return json({ error: 'join first' }, 401);
    const body = (await request.json().catch(() => null)) as { key?: unknown } | null;
    const key = typeof body?.key === 'string' ? body.key : '';
    if (!(await stage(kv())).some((q) => q.key === key)) return json({ error: 'no such question on stage' }, 404);

    const votes = await vote(kv(), key, identityOf(session.role, session.id));
    if (votes === null) return json({ error: 'you voted for this question already' }, 409);
    try {
      await rest().rooms.sendMessage(roomName(), { topic: 'votes', payload: JSON.stringify({ key, votes }) });
    } catch (err) {
      if (!notFound(err)) throw err;
    }
    return json({ key, votes });
  });
}
