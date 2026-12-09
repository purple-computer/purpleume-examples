import { WHIP_HOURS, handle, isHost, json, limited, showEvent, whipToken } from '@/lib/server';

// POST /api/host/whip: the settings for broadcasting from OBS over WHIP. The
// bearer token is the stream key. Signed-in performer only.
export async function POST(request: Request) {
  return handle(async () => {
    if (!(await isHost())) return json({ error: 'sign in as the performer' }, 401);
    const slow = await limited(request, 'host', 'whip', 10, 60);
    if (slow) return slow;
    return json({ server: 'https://global.rtc.purpleume.com/whip', token: whipToken(showEvent()), hours: WHIP_HOURS });
  });
}
