// POST /api/host/token: the host's token for the browser, to go live with the
// camera and to watch the stage. Signed-in host only.
import { handle, hostToken, isHost, json, limited } from '../_lib.js';

/** @param {Request} request */
export async function POST(request) {
  return handle(async () => {
    if (!isHost(request)) return json({ error: 'sign in as the host' }, 401);
    const slow = await limited(request, 'host', 'host-token', 30, 60);
    if (slow) return slow;
    return json({ token: hostToken() });
  });
}
