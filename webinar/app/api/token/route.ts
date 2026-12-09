import { handle, json } from '@/lib/http';
import { accessToken } from '@/lib/purpleume';
import { identityOf } from '@/lib/roles';
import { sessionOf } from '@/lib/session';
import { roomName, type Session } from '@/lib/webinar';

// Seconds a token is valid for joining. The SDK asks again through getToken
// when it reconnects later.
export const TTL = 600;

// POST /api/token: a token for the webinar room, by role.
export async function POST(request: Request) {
  return handle(async () => {
    const session = sessionOf<Session>(request);
    if (!session) return json({ error: 'join first' }, 401);

    // purpleume:excerpt start
    const presenter = session.role === 'presenter';
    const token = accessToken().mint({
      room: roomName(),
      // The role is part of the identity, so pages know whom to ask.
      identity: identityOf(session.role, session.id),
      name: session.name,
      ttl: TTL,
      // Written out: a token without grants allows everything.
      grants: presenter
        ? // Presenters: camera, microphone and slides (screen), and messages.
          { publish: true, subscribe: true, sources: ['camera', 'microphone', 'screen'], message: true }
        : // Attendees watch and listen. The message grant lets them send
          // questions; they receive messages without it.
          { publish: false, subscribe: true, sources: [], message: true },
    });
    return json({ token, role: session.role, identity: identityOf(session.role, session.id) });
    // purpleume:excerpt end
  });
}
