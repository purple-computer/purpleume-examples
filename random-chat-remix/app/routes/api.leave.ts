// POST /api/leave: out of the queue and out of the current match, before
// looking for the next person or stopping.
import { handle, store, visitorOf } from '../lib/chat.server';
import type { Route } from './+types/api.leave';

export async function action({ request }: Route.ActionArgs) {
  return handle(request, async () => {
    const visitor = visitorOf(request, false);
    if (visitor) await store().leave(visitor.id);
    return new Response(null, { status: 204 });
  });
}
