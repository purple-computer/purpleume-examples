import { isHost } from '@/lib/host';
import { handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';
import { queued, tick } from '@/lib/meeting';

// GET /api/host/state: the fan in their turn, the queue, and whether it is paused. Moves the event on.
export async function GET(request: Request) {
  return handle(async () => {
    if (!isHost(request)) return json({ error: 'sign in first' }, 401);
    const store = kv();
    const turn = await tick(store);
    const fan = (t: { id: string; name: string; status: string; endsAt: number }) => ({ id: t.id, name: t.name, status: t.status, endsAt: t.endsAt });
    return json({
      current: turn ? fan(turn) : null,
      queued: (await queued(store)).map(fan),
      paused: (await store.get<boolean>('paused')) === true,
      now: Date.now(),
    });
  });
}
