import { advance, callById, type Call } from '@/lib/calls';
import { handle, json } from '@/lib/http';
import { currentInterpreter } from '@/lib/interpreters';
import { kv } from '@/lib/kv';

// GET /api/interpreter/inbox: moves the open requests on, and returns the
// offer for this interpreter, if any. The console asks every two seconds.
export async function GET(request: Request) {
  return handle(async () => {
    const store = kv();
    const who = await currentInterpreter(store, request);
    if (!who) return json({ error: 'sign in first' }, 401);
    let offer: Call | null = null;
    for (const id of await store.list('requests')) {
      const call = await callById(store, id);
      if (!call) continue;
      await advance(store, call);
      if (call.request?.status === 'offered' && call.request.interpreterId === who.id) offer = call;
    }
    return json({
      me: { name: who.name, pairs: who.pairs, available: who.available, busy: who.busy },
      offer: offer ? { callId: offer.id, pair: offer.request!.pair, expiresAt: offer.request!.offeredAt + 30_000 } : null,
    });
  });
}
