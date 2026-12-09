import { doors } from '@/lib/event';
import { clientIp, handle, json, limited, showEvent, store, ticketId } from '@/lib/server';

// GET /api/tickets/<id>: the ticket's status, for its page. The page asks
// every few seconds until the webhook has made the ticket paid.
export async function GET(request: Request, ctx: RouteContext<'/api/tickets/[id]'>) {
  return handle(async () => {
    const slow = await limited(request, clientIp(request) || 'local', 'ticket', 120, 60);
    if (slow) return slow;
    const id = ticketId((await ctx.params).id);
    const ticket = id ? await store().ticket(id) : null;
    if (!ticket) return json({ error: 'no such ticket' }, 404);
    const event = showEvent();
    const now = Date.now();
    return json({ status: ticket.status, title: event.title, startsAt: event.startsAt, doors: doors(event, now), now });
  });
}
