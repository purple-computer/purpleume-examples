// POST /api/token: a new token for the room of the visitor's current match.
// The SDK asks for it (getToken) when it has to reconnect after the first
// token's 10 minutes are over.
import { handle, json, limited, mint, store, visitorOf } from '../lib/chat.server';
import type { Route } from './+types/api.token';

export async function action({ request }: Route.ActionArgs) {
  return handle(request, async () => {
    const visitor = visitorOf(request, false);
    if (!visitor) return json({ error: 'no match' }, 404);
    const slow = await limited(request, visitor.id, 'token', 30, 60);
    if (slow) return slow;

    const call = await store().call(visitor.id);
    if (!call) return json({ error: 'no match' }, 404);
    return json({ token: mint(call.room, visitor.id) });
  });
}
