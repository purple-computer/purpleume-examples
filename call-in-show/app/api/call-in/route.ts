import { body, cleanText, handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';
import { callerOf, lineup, QUEUE_MAX, viewerId, type Caller } from '@/lib/show';

// POST /api/call-in {"name", "topic"}: joins the queue.
export async function POST(request: Request) {
  return handle(async () => {
    const id = viewerId(request);
    if (!id) return json({ error: 'open the show page first' }, 401);
    const b = await body(request);
    const name = cleanText(b.name, 30);
    const topic = cleanText(b.topic, 80);
    if (!name || !topic) return json({ error: 'name and topic, please' }, 400);
    const store = kv();
    const current = await callerOf(store, id);
    if (current && current.state !== 'done') return json({ error: 'you are already in line' }, 409);
    if ((await lineup(store)).waiting.length >= QUEUE_MAX) return json({ error: 'the line is full, try again later' }, 503);
    const caller: Caller = { id, name, topic, state: 'waiting', airIdentity: '', queuedAt: Date.now() };
    await store.set(`caller:${id}`, caller);
    await store.remove('queue', id);
    await store.append('queue', id);
    return json({ state: 'waiting' });
  });
}
