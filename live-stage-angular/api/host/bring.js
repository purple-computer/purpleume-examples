// POST /api/host/bring {"viewer": "v-..."}: brings a viewer whose hand is up
// on stage. Their page notices within 2 seconds, asks /api/token for a token
// that can publish, and joins again with it. Signed-in host only.
import { body, handle, isHost, isViewerId, json, limited, noContent, store } from '../_lib.js';
import { newStageIdentity } from '../_store.js';

/** @param {Request} request */
export async function POST(request) {
  return handle(async () => {
    if (!isHost(request)) return json({ error: 'sign in as the host' }, 401);
    const slow = await limited(request, 'host', 'host-change', 60, 60);
    if (slow) return slow;

    const viewer = (await body(request)).viewer;
    if (!isViewerId(viewer)) return json({ error: 'viewer is required' }, 400);
    const id = /** @type {string} */ (viewer);
    const result = await store().bring(id, newStageIdentity(id));
    if (result.status === 'full') return json({ error: 'the stage is full' }, 409);
    if (result.status === 'not_raised') return json({ error: 'that hand is no longer up' }, 409);
    return noContent();
  });
}
