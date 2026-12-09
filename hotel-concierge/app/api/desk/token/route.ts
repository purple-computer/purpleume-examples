import { CONCIERGE_IDENTITY, current, visitorOf } from '@/lib/desk';
import { handle, json } from '@/lib/http';
import { accessToken } from '@/lib/purpleume';

// POST /api/desk/token: the concierge's token for the current call. The
// concierge always shows the camera, and may send notes (the message grant).
export async function POST(request: Request) {
  return handle(async () => {
    if (visitorOf(request)?.role !== 'concierge') return json({ error: 'concierge only' }, 403);
    const call = await current();
    if (!call?.room) return json({ error: 'no call has been answered' }, 409);
    const token = accessToken().mint({
      room: call.room,
      identity: CONCIERGE_IDENTITY,
      name: 'Concierge',
      ttl: 300,
      grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: true },
    });
    return json({ token, room: call.room });
  });
}
