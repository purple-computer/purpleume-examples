// POST /api/match: pairs the visitor with someone, or keeps them waiting. The
// page calls it about once a second while it waits. When a match is made, the
// answer carries a token for the new room; the browser never picks the room.
import { clientIp, handle, json, limited, mint, store, visitorOf } from '../lib/chat.server';
import type { Route } from './+types/api.match';

export async function action({ request }: Route.ActionArgs) {
  return handle(request, async () => {
    const visitor = visitorOf(request, true);
    const cookie: Record<string, string> = visitor.setCookie ? { 'set-cookie': visitor.setCookie } : {};
    const slow = await limited(request, visitor.id, 'match', 90, 60);
    if (slow) return slow;

    const result = await store().match(visitor.id, clientIp(request));
    if (result.status === 'banned') return json({ status: 'banned' }, 403, cookie);
    if (result.status === 'waiting') return json({ status: 'waiting' }, 200, cookie);
    return json({ status: 'matched', token: mint(result.room, visitor.id) }, 200, cookie);
  });
}
