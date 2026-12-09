// POST /api/host/stage: raised hands and the guests on stage. The host's page
// asks every 2 seconds. Signed-in host only.
import { handle, isHost, json, limited, store } from '../_lib.js';

/** @param {Request} request */
export async function POST(request) {
  return handle(async () => {
    if (!isHost(request)) return json({ error: 'sign in as the host' }, 401);
    const slow = await limited(request, 'host', 'host-stage', 120, 60);
    if (slow) return slow;

    const { hands, stage } = await store().list();
    // Only what the host's page shows.
    /** @param {import('../_store.js').Viewer} v */
    const show = ({ id, name, stageIdentity }) => ({ id, name, identity: stageIdentity || undefined });
    return json({ hands: hands.map(show), stage: stage.map(show) });
  });
}
