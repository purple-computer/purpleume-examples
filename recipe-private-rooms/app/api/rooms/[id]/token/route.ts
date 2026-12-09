import { getGroup, identityOf, isMember, roomOf } from '@/lib/groups';
import { handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';
import { accessToken } from '@/lib/purpleume';
import { USERS, userOf } from '@/lib/session';

// Seconds a token is valid for joining. The page asks for a new one through
// getToken whenever it reconnects, so each reconnect repeats the check below.
export const TTL = 300;

// POST /api/rooms/<group id>/token: a token for the group's room, for members only.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    // purpleume:excerpt start
    const userId = userOf(request);
    if (!userId) return json({ error: 'sign in first' }, 401);
    const group = await getGroup(kv(), (await params).id);
    if (!group) return json({ error: 'no such group' }, 404);
    // The check that makes the room private: no membership, no token.
    if (!isMember(group, userId)) return json({ error: 'not a member of this group' }, 403);

    const token = accessToken().mint({
      // Both made by the server from your ids: the browser sends neither.
      room: roomOf(group.id),
      identity: identityOf(userId),
      name: USERS[userId],
      ttl: TTL,
      // Written out: a token without grants allows everything.
      grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'] },
    });
    return json({ token });
    // purpleume:excerpt end
  });
}
