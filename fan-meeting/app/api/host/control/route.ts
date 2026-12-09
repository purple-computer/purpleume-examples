import { isHost } from '@/lib/host';
import { body, handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';
import { current, endTurn } from '@/lib/meeting';

// POST /api/host/control {"action"}: pause or resume the queue, or end the current turn now.
export async function POST(request: Request) {
  return handle(async () => {
    if (!isHost(request)) return json({ error: 'sign in first' }, 401);
    const action = (await body(request)).action;
    const store = kv();
    if (action === 'pause' || action === 'resume') {
      await store.set('paused', action === 'pause');
      return json({ paused: action === 'pause' });
    }
    if (action === 'end') {
      const turn = await current(store);
      if (!turn) return json({ error: 'nobody is on a turn' }, 404);
      await endTurn(store, turn);
      return json({ ended: turn.id });
    }
    return json({ error: 'action: pause, resume or end' }, 400);
  });
}
