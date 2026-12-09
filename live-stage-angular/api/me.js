// POST /api/me: where the viewer is now (audience, raised or stage). The page
// asks every 2 seconds while the hand is up or the viewer is on stage, which
// also tells the server that the page is still open.
import { handle, json, limited, store, viewerId } from './_lib.js';

/** @param {Request} request */
export async function POST(request) {
  return handle(async () => {
    const id = viewerId(request);
    if (!id) return json({ error: 'join first' }, 404);
    const slow = await limited(request, id, 'me', 60, 60);
    if (slow) return slow;

    const viewer = await store().touch(id);
    return json({ state: viewer.state });
  });
}
