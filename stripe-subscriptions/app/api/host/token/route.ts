import { handle, json } from '@/lib/http';
import { HOST_IDENTITY, isHost, liveRoom } from '@/lib/people';
import { accessToken } from '@/lib/purpleume';

// POST /api/host/token: the host's token: camera, microphone and screen.
export async function POST(request: Request) {
  return handle(async () => {
    if (!isHost(request)) return json({ error: 'hosts only' }, 403);
    const token = accessToken().mint({
      room: liveRoom(),
      identity: HOST_IDENTITY,
      name: 'Host',
      ttl: 3600,
      grants: { publish: true, subscribe: true, sources: ['camera', 'microphone', 'screen'], message: true },
    });
    return json({ token });
  });
}
