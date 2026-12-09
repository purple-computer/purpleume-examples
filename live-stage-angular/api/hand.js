// POST /api/hand {"raised": true|false}: raises or lowers the viewer's hand.
import { body, handle, json, limited, store, viewerId } from './_lib.js';

/** @param {Request} request */
export async function POST(request) {
  return handle(async () => {
    const id = viewerId(request);
    if (!id) return json({ error: 'join first' }, 404);
    const slow = await limited(request, id, 'hand', 20, 60);
    if (slow) return slow;

    const viewer = await store().setHand(id, (await body(request)).raised === true);
    return json({ state: viewer.state });
  });
}
