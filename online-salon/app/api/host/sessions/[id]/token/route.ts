import { handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';
import { HOST_IDENTITY, isHost } from '@/lib/people';
import { accessToken } from '@/lib/purpleume';
import { getSession, roomOf } from '@/lib/salon';

// POST /api/host/sessions/<id>/token: the host's token: camera, microphone, screen.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    if (!isHost(request)) return json({ error: 'hosts only' }, 401);
    const session = await getSession(kv(), (await params).id);
    if (!session) return json({ error: 'no such session' }, 404);
    const token = accessToken().mint({
      room: roomOf(session),
      identity: HOST_IDENTITY,
      name: 'Host',
      ttl: 3600,
      grants: { publish: true, subscribe: true, sources: ['camera', 'microphone', 'screen'], message: true },
    });
    return json({ token });
  });
}
