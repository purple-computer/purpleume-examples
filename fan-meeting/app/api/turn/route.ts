import { handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';
import { queued, ticketOfRequest, tick } from '@/lib/meeting';

// GET /api/turn: the fan's place in the queue, or their turn. Moves the event on.
export async function GET(request: Request) {
  return handle(async () => {
    const store = kv();
    if (!(await ticketOfRequest(store, request))) return json({ error: 'redeem a ticket first' }, 401);
    await tick(store);
    const t = (await ticketOfRequest(store, request))!;
    const position = (await queued(store)).findIndex((q) => q.id === t.id) + 1;
    return json({ status: t.status, name: t.name, position, turnSeconds: t.turnSeconds, endsAt: t.endsAt, now: Date.now() });
  });
}
