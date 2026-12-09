import { invite, tour, visitorIdentity, visitorOf } from '@/lib/tours';
import { body, handle, json } from '@/lib/http';
import { notFound, rest } from '@/lib/purpleume';

// POST /api/guide/invite { tour, identity }: the guide invites a visitor to
// speak. The server notes it, so the visitor's next token allows the
// microphone, and tells the visitor's page with a message only they receive.
export async function POST(request: Request) {
  return handle(async () => {
    if (visitorOf(request)?.role !== 'guide') return json({ error: 'staff only' }, 403);
    const input = await body(request);
    const t = await tour(String(input.tour ?? ''));
    const seat = Number(/^visitor-(\d+)$/.exec(String(input.identity ?? ''))?.[1]);
    if (!t || !t.tickets.some((x) => x.seat === seat)) return json({ error: 'no such visitor on this tour' }, 404);
    await invite(t.id, seat);
    try {
      // Sent by the server, so it arrives without `from`: the page can tell it from a visitor's message.
      await rest().rooms.sendMessage(t.room, { topic: 'invite', payload: 'speak', to: [visitorIdentity(seat)] });
    } catch (err) {
      // not_found: the visitor is not in the room now; their page asks /me when it comes back.
      if (!notFound(err)) throw err;
    }
    return json({ invited: visitorIdentity(seat) });
  });
}
