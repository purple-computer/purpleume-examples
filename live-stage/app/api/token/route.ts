import { handle, json, limited, store, viewerId, viewerToken } from '@/lib/server';

// POST /api/token: a new token for the viewer, for what they are now: in the
// audience or on stage. The page asks for it when it moves between the two,
// and the SDK asks for it (getToken) when it has to reconnect after the first
// token's 10 minutes are over.
export async function POST(request: Request) {
  return handle(async () => {
    const id = await viewerId(false);
    if (!id) return json({ error: 'join first' }, 404);
    const slow = await limited(request, id, 'token', 30, 60);
    if (slow) return slow;

    const viewer = await store().touch(id);
    return json({ state: viewer.state, token: viewerToken(viewer) });
  });
}
