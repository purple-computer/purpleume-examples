import { currentSession, handle, json, limited, mintFor, sessionId, store } from '@/lib/server';

// POST /api/token: a connection token for the visitor's class. The page asks
// for one to join, to join again after the teacher allowed or stopped them
// speaking, and the SDK asks for one (getToken) when it has to reconnect
// after the first token's 10 minutes are over.
export async function POST(request: Request) {
  return handle(async () => {
    const session = await currentSession();
    if (!session) return json({ error: 'not in a class' }, 404);
    const slow = await limited(request, await sessionId(), 'token', 30, 60);
    if (slow) return slow;

    const info = await store().getClass(session.code);
    if (!info) return json({ error: 'the class has ended' }, 410);
    return json({ token: await mintFor(session, info.room) });
  });
}
