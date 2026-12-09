// POST /api/host/whip: the settings for broadcasting from OBS over WHIP. The
// bearer token is the stream key. Signed-in host only.
import { WHIP_HOURS, handle, isHost, json, limited, whipToken } from '../_lib.js';

/** @param {Request} request */
export async function POST(request) {
  return handle(async () => {
    if (!isHost(request)) return json({ error: 'sign in as the host' }, 401);
    const slow = await limited(request, 'host', 'whip', 10, 60);
    if (slow) return slow;
    return json({ server: 'https://global.rtc.purpleume.com/whip', token: whipToken(), hours: WHIP_HOURS });
  });
}
