// POST /api/host/send-back {"viewer": "v-..."}: sends a guest back to the
// audience. The server removes their stage identity from the room; their page
// then joins again with a view-only token. Signed-in host only.
import { body, handle, isHost, isViewerId, json, limited, noContent, sendToAudience } from '../_lib.js';

/** @param {Request} request */
export async function POST(request) {
  return handle(async () => {
    if (!isHost(request)) return json({ error: 'sign in as the host' }, 401);
    const slow = await limited(request, 'host', 'host-change', 60, 60);
    if (slow) return slow;

    const viewer = (await body(request)).viewer;
    if (!isViewerId(viewer)) return json({ error: 'viewer is required' }, 400);
    await sendToAudience(/** @type {string} */ (viewer));
    return noContent();
  });
}
