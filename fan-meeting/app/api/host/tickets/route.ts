import { isHost } from '@/lib/host';
import { body, handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';
import { issueTickets, ticketById } from '@/lib/meeting';

// GET /api/host/tickets: the tickets issued, with their links and status.
export async function GET(request: Request) {
  return handle(async () => {
    if (!isHost(request)) return json({ error: 'sign in first' }, 401);
    const store = kv();
    const ids = (await store.list('tickets')).slice(-100);
    const tickets = (await Promise.all(ids.map((id) => ticketById(store, id)))).filter((t) => t !== null);
    const origin = new URL(request.url).origin;
    return json({ tickets: tickets.map((t) => ({ id: t.id, link: `${origin}/?code=${t.code}`, status: t.status, name: t.name, turnSeconds: t.turnSeconds })) });
  });
}

// POST /api/host/tickets {"count", "turnSeconds"}: issues tickets. Stands in for your checkout.
export async function POST(request: Request) {
  return handle(async () => {
    if (!isHost(request)) return json({ error: 'sign in first' }, 401);
    const b = await body(request);
    const count = Number(b.count);
    const turnSeconds = Number(b.turnSeconds);
    if (!Number.isInteger(count) || count < 1 || count > 50) return json({ error: 'count: 1 to 50' }, 400);
    if (!Number.isInteger(turnSeconds) || turnSeconds < 15 || turnSeconds > 600) return json({ error: 'turnSeconds: 15 to 600' }, 400);
    const tickets = await issueTickets(kv(), count, turnSeconds);
    return json({ issued: tickets.length });
  });
}
