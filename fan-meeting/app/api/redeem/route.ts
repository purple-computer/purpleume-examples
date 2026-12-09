import { body, cleanText, handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';
import { ticketByCode, ticketCookie } from '@/lib/meeting';

// POST /api/redeem {"code", "name"}: a ticket joins the queue.
export async function POST(request: Request) {
  return handle(async () => {
    const b = await body(request);
    const store = kv();
    const t = await ticketByCode(store, b.code);
    if (!t) return json({ error: 'This ticket is not valid.' }, 404);
    if (t.status === 'used') return json({ error: 'This ticket has been used.' }, 410);
    if (t.status === 'unused') {
      const name = cleanText(b.name, 30);
      if (!name) return json({ error: 'type the name the talent will see' }, 400);
      await store.set(`ticket:${t.id}`, { ...t, status: 'queued', name, queuedAt: Date.now() });
      await store.append('queue', t.id);
    }
    // Already queued: the same ticket opened again, on this or another device.
    return json({ ok: true }, 200, { 'set-cookie': ticketCookie(t.code) });
  });
}
