import { isHost } from '@/lib/host';
import { handle, json } from '@/lib/http';
import { accessToken } from '@/lib/purpleume';
import { HOST_IDENTITY, showRoom } from '@/lib/show';

// POST /api/host/token: the host's camera and microphone in the show room.
export async function POST(request: Request) {
  return handle(async () => {
    if (!isHost(request)) return json({ error: 'sign in as the host first' }, 401);
    const token = accessToken().mint({
      room: showRoom(),
      identity: HOST_IDENTITY,
      name: 'Host',
      ttl: 300,
      grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false },
    });
    return json({ token });
  });
}
