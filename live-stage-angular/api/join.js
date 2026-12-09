// POST /api/join {"name": "..."}: a viewer starts watching. The answer
// carries a token for the room; the server decides the room, the identity and
// what the token allows (view-only, unless the host has brought this viewer
// on stage).
import { body, cleanName, handle, json, limited, newViewer, store, viewerId, viewerToken } from './_lib.js';

/** @param {Request} request */
export async function POST(request) {
  return handle(async () => {
    const known = viewerId(request);
    const fresh = known ? null : newViewer();
    const id = known ?? /** @type {{ id: string }} */ (fresh).id;
    const slow = await limited(request, id, 'join', 20, 60);
    if (slow) return slow;

    const viewer = await store().touch(id, cleanName((await body(request)).name));
    return json({ state: viewer.state, token: viewerToken(viewer) }, 200, fresh ? { 'set-cookie': fresh.header } : {});
  });
}
