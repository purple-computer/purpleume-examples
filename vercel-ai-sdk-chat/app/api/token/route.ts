import { handle, json } from '@/lib/http';
import { accessToken } from '@/lib/purpleume';
import { sessionOf } from '@/lib/session';
import { identityOf, roomName, type Session } from '@/lib/team';

// Seconds a token is valid for joining. The SDK asks again through getToken
// when it reconnects later.
export const TTL = 600;

// POST /api/token: a token for the team room, for a visitor who joined with
// the passcode. The room and the identity come from the server.
export async function POST(request: Request) {
  return handle(async () => {
    const session = sessionOf<Session>(request);
    if (!session) return json({ error: 'join first' }, 401);
    const token = accessToken().mint({
      room: roomName(),
      identity: identityOf(session),
      name: session.name,
      ttl: TTL,
      // Written out: a token without grants allows everything. The message
      // grant lets people write in the chat.
      grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: true },
    });
    return json({ token });
  });
}
