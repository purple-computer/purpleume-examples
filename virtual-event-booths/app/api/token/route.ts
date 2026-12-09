import type { Grants } from '@purpleume/server';

import { roomFor, type Session } from '@/lib/event';
import { handle, json } from '@/lib/http';
import { identityOf } from '@/lib/program';
import { accessToken } from '@/lib/purpleume';
import { sessionOf } from '@/lib/session';

// Seconds a token is valid for joining. The SDK asks again through getToken
// when it reconnects later.
export const TTL = 600;

// POST /api/token {"target": "stage" | "booth:<id>"}: a token for the main
// stage or one booth. The browser names a place on the agenda; the room name
// and the grants come from the server.
export async function POST(request: Request) {
  return handle(async () => {
    const session = sessionOf<Session>(request);
    if (!session) return json({ error: 'join first' }, 401);
    const body = (await request.json().catch(() => null)) as { target?: unknown } | null;
    const room = roomFor(body?.target);
    if (!room) return json({ error: 'no such place: send "stage" or "booth:<id>"' }, 404);

    // purpleume:excerpt start
    const onStage = body?.target === 'stage';
    // Written out: a token without grants allows everything.
    const grants: Grants = !onStage
      ? // A booth is a small group call: staff and visitors all talk, and chat.
        { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: true }
      : session.role === 'speaker'
        ? // Speakers present: camera, microphone and slides (screen).
          { publish: true, subscribe: true, sources: ['camera', 'microphone', 'screen'], message: true }
        : // Everyone else watches the stage. Announcements from the server
          // still arrive: receiving messages needs no grant.
          { publish: false, subscribe: true, sources: [], message: false };
    const identity = identityOf(session.role, session.id);
    const token = accessToken().mint({
      room,
      identity,
      name: session.name,
      ttl: TTL,
      grants,
    });
    return json({ token, identity, role: session.role });
    // purpleume:excerpt end
  });
}
