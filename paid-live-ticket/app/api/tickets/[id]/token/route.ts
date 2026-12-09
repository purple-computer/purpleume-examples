import { handle, json, limited, showEvent, store, ticketId, ticketToken } from '@/lib/server';

// POST /api/tickets/<id>/token: a view-only token for the show, for a paid
// ticket while the doors are open. Also what getToken calls to reconnect, so
// a refunded ticket cannot come back.
export async function POST(request: Request, ctx: RouteContext<'/api/tickets/[id]/token'>) {
  return handle(async () => {
    const id = ticketId((await ctx.params).id);
    if (!id) return json({ error: 'no such ticket' }, 404);
    const slow = await limited(request, id, 'token', 20, 60);
    if (slow) return slow;
    const ticket = await store().ticket(id);
    if (!ticket) return json({ error: 'no such ticket' }, 404);
    const result = ticketToken(ticket, showEvent(), Date.now());
    if ('token' in result) return json({ token: result.token });
    return json({ error: result.error, opensAt: result.opensAt }, result.status);
  });
}
