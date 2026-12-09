import { handle, json } from '@/lib/http';
import { accessToken } from '@/lib/purpleume';
import { sessionOf } from '@/lib/session';
import { identityOf, roomName, type Session } from '@/lib/shop';

// Seconds a token is valid for joining. The SDK asks again through getToken
// when it reconnects later.
export const TTL = 600;

// POST /api/token: a token for the show's room. The host goes on camera;
// viewers watch and comment.
export async function POST(request: Request) {
  return handle(async () => {
    const session = sessionOf<Session>(request);
    if (!session) return json({ error: 'join first' }, 401);
    const host = session.role === 'host';
    const token = accessToken().mint({
      room: roomName(),
      identity: identityOf(session),
      name: session.name,
      ttl: TTL,
      // Written out: a token without grants allows everything. Viewers may
      // send comments (the message grant) but not appear on camera.
      grants: host
        ? { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: true }
        : { publish: false, subscribe: true, sources: [], message: true },
    });
    return json({ token, role: session.role, identity: identityOf(session) });
  });
}
