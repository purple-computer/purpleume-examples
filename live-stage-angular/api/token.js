// POST /api/token: a new token for the viewer, for what they are now: in the
// audience or on stage. The page asks for it when it moves between the two,
// and the SDK asks for it (getToken) when it has to reconnect after the first
// token's 10 minutes are over.
import { handle, json, limited, store, viewerId, viewerToken } from './_lib.js';

/** @param {Request} request */
export async function POST(request) {
  return handle(async () => {
    const id = viewerId(request);
    if (!id) return json({ error: 'join first' }, 404);
    const slow = await limited(request, id, 'token', 30, 60);
    if (slow) return slow;

    const viewer = await store().touch(id);
    return json({ state: viewer.state, token: viewerToken(viewer) });
  });
}
