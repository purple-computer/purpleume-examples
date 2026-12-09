import { getGroup, identityOf, roomOf, setMember } from '@/lib/groups';
import { handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';
import { rest } from '@/lib/purpleume';
import { USERS, userOf } from '@/lib/session';

// POST /api/rooms/<group id>/members {"userId", "member": true|false}: the
// group's owner adds or removes a member. Removing also puts them out of a
// call in progress, with a ban.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const userId = userOf(request);
    if (!userId) return json({ error: 'sign in first' }, 401);
    const group = await getGroup(kv(), (await params).id);
    if (!group) return json({ error: 'no such group' }, 404);
    if (group.owner !== userId) return json({ error: 'only the owner of the group may do that' }, 403);

    const body = (await request.json().catch(() => null)) as { userId?: unknown; member?: unknown } | null;
    const target = typeof body?.userId === 'string' && body.userId in USERS ? body.userId : null;
    if (!target || typeof body?.member !== 'boolean') return json({ error: 'send {"userId", "member": true|false}' }, 400);
    if (target === group.owner) return json({ error: 'the owner stays a member' }, 400);

    // Your data first: from now on the token route refuses this user.
    const next = await setMember(kv(), group, target, body.member);
    let removedFromCall = false;
    if (!body.member) {
      try {
        // Out of the call now, and no rejoining with a token they still hold.
        await rest().participants.remove(roomOf(group.id), identityOf(target), { ban: true });
        removedFromCall = true;
      } catch (err) {
        // not_found: they are not in the call (or nobody is). Anything else is
        // logged; their next token request is refused either way.
        if ((err as { code?: string }).code !== 'not_found') console.error('remove:', err);
      }
    }
    return json({ members: next.members, removedFromCall });
  });
}
