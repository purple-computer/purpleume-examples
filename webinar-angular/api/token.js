// POST /api/token: a token for the webinar room, by the role in the session.
import { accessToken, handle, identityOf, json, roomName, sessionOf } from './_lib.js';

// Seconds a token is valid for joining. The SDK asks again through getToken
// when it reconnects later.
export const TTL = 600;

// purpleume:excerpt start
export async function POST(request) {
  return handle(async () => {
    // Who the visitor is comes from the signed cookie, never from the body.
    const session = sessionOf(request);
    if (!session) return json({ error: 'join first' }, 401);

    const identity = identityOf(session);
    const token = accessToken().mint({
      room: roomName(),
      identity, // "presenter-..." or "attendee-...": pages know whom to ask
      name: session.name,
      ttl: TTL,
      // Written out: a token without grants allows everything.
      grants:
        session.role === 'presenter'
          ? // Camera, microphone and slides (screen), and messages.
            { publish: true, subscribe: true, sources: ['camera', 'microphone', 'screen'], message: true }
          : // Attendees watch and listen. The message grant lets them send
            // questions; they receive messages without it.
            { publish: false, subscribe: true, sources: [], message: true },
    });
    return json({ token, role: session.role, identity });
  });
}
// purpleume:excerpt end
