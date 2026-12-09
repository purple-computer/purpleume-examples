import { isHost } from '@/lib/host';
import { handle, json } from '@/lib/http';
import { meetRoom, TALENT_IDENTITY } from '@/lib/meeting';
import { accessToken } from '@/lib/purpleume';

// POST /api/host/token: the talent's camera and microphone for the whole event.
export async function POST(request: Request) {
  return handle(async () => {
    if (!isHost(request)) return json({ error: 'sign in first' }, 401);
    const token = accessToken().mint({
      room: meetRoom(),
      identity: TALENT_IDENTITY,
      name: 'Talent',
      ttl: 300,
      grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false },
    });
    return json({ token });
  });
}
