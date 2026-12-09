import { householdById } from '@/lib/guests';
import { handle, json } from '@/lib/http';
import { accessToken, notFound, rest } from '@/lib/purpleume';
import { sessionOf } from '@/lib/session';
import { GUEST_PREFIX, VENUE_IDENTITY } from '@/lib/shared';
import { roomName, VIEWERS_PER_CODE, type Session } from '@/lib/wedding';

// Seconds a token is valid for joining. The SDK asks again through getToken
// when it reconnects later.
export const TTL = 600;

/** People in the room now with this household's invitation code, other than `except`. */
async function viewersOf(household: string, except: string): Promise<number> {
  let n = 0;
  try {
    for await (const p of rest().participants.listAll(roomName())) {
      if (p.identity.startsWith(`${GUEST_PREFIX}${household}-`) && p.identity !== except) n++;
    }
  } catch (err) {
    // not_found: the room is not open yet, so nobody is watching.
    if (!notFound(err)) throw err;
  }
  return n;
}

// POST /api/token: a token for the ceremony room. Guests watch; the venue sends.
export async function POST(request: Request) {
  return handle(async () => {
    const session = sessionOf<Session>(request);
    if (!session) return json({ error: 'open your invitation first' }, 401);

    if (session.kind === 'venue') {
      const token = accessToken().mint({
        room: roomName(),
        identity: VENUE_IDENTITY,
        name: 'Venue',
        ttl: TTL,
        // Written out: a token without grants allows everything.
        grants: { publish: true, subscribe: false, sources: ['camera', 'microphone'], message: false },
        // Every token of a room asks for the same resolution.
        maxResolution: '720p',
      });
      return json({ token });
    }

    // purpleume:excerpt start
    const household = householdById(session.household);
    if (!household) return json({ error: 'this invitation is no longer on the guest list' }, 403);
    // The household and the session are in the identity, so the keepsake page
    // knows who watched, and a code passed around can be counted.
    const identity = `${GUEST_PREFIX}${household.id}-${session.id}`;
    if ((await viewersOf(household.id, identity)) >= VIEWERS_PER_CODE) {
      return json({ error: `${VIEWERS_PER_CODE} people are already watching with this invitation` }, 403);
    }
    const token = accessToken().mint({
      room: roomName(),
      identity,
      name: `${session.names} (${household.name})`,
      ttl: TTL,
      // Guests watch and listen. They receive the guest book entries the
      // server sends; their own entries go through /api/guestbook.
      grants: { publish: false, subscribe: true, sources: [], message: false },
      maxResolution: '720p',
    });
    return json({ token, household: household.name });
    // purpleume:excerpt end
  });
}
