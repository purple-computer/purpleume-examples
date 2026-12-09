import { handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';
import { accessToken } from '@/lib/purpleume';
import { blocked } from '@/lib/reports';
import { isRoomName } from '@/lib/rules';
import { sessionOf } from '@/lib/session';
import { identityOf, type User } from '@/lib/users';

// Seconds a token is valid for joining. Short, because a ban through the REST
// API keeps someone out of a room only while their tokens are valid; the
// blocklist below does the rest.
export const TTL = 600;

// POST /api/token {"room"}: a token for a room, unless the user is blocked.
export async function POST(request: Request) {
  return handle(async () => {
    const user = sessionOf<User>(request);
    if (!user) return json({ error: 'join first' }, 401);
    const body = (await request.json().catch(() => null)) as { room?: unknown } | null;
    if (!isRoomName(body?.room)) return json({ error: 'room names are lowercase letters, digits and dashes' }, 400);

    // The check that makes a ban hold in every room, and after it ends.
    const block = await blocked(kv(), identityOf(user));
    if (block) return json({ error: 'you are banned', until: block.until }, 403);

    const token = accessToken().mint({
      room: body.room,
      identity: identityOf(user),
      name: user.name,
      ttl: TTL,
      // Written out: a token without grants allows everything.
      grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'] },
    });
    return json({ token, identity: identityOf(user) });
  });
}
