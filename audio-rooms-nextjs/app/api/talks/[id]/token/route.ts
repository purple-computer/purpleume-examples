import { handle, json } from '@/lib/http';
import { talkToken } from '@/lib/purpleume';
import { cookieOf, HOST_COOKIE, isHostValue, LISTENER_COOKIE, listenerOf } from '@/lib/session';
import { cleanTopic, isInvite, roomOf } from '@/lib/talks';

// POST /api/talks/<id>/token {"invite"?, "topic"?}: the host's token, a
// speaker's (with an invitation the host sent to this listener) or a
// listener's. Asked again on every reconnect, so an expired invitation
// means the listener comes back as a listener.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const room = roomOf((await params).id);
    if (!room) return json({ error: 'no such talk' }, 404);
    const body = await request.json().catch(() => null);
    if (isHostValue(cookieOf(request, HOST_COOKIE))) return json({ token: talkToken(room, 'host', null, cleanTopic(body?.topic)), role: 'host' });
    const listener = listenerOf(cookieOf(request, LISTENER_COOKIE));
    if (!listener) return json({ error: 'enter a name first' }, 401);
    const role = isInvite(room, listener.identity, body?.invite) ? 'speaker' : 'listener';
    return json({ token: talkToken(room, role, listener), role });
  });
}
