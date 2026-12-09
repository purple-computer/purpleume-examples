import { isHost } from '@/lib/host';
import { handle, json } from '@/lib/http';
import { byId } from '@/lib/invites';
import { kv } from '@/lib/kv';
import { accessToken } from '@/lib/purpleume';

// POST /api/invites/<id>/host-token: the host's own token for the link's room.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    if (!isHost(request)) return json({ error: 'sign in as the host first' }, 401);
    const invite = await byId(kv(), (await params).id);
    if (!invite) return json({ error: 'no such invite' }, 404);
    const token = accessToken().mint({
      room: invite.room,
      identity: 'host',
      name: 'Host',
      ttl: 300,
      grants: { publish: true, subscribe: true, sources: ['camera', 'microphone', 'screen'], message: false },
    });
    return json({ token });
  });
}
