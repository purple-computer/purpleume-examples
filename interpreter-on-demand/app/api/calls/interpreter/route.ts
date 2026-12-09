import { advance, callOf, PAIRS, tellCallers, type Pair } from '@/lib/calls';
import { body, handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';

// POST /api/calls/interpreter {"id" | "code", "pair"}: either caller asks for an interpreter.
export async function POST(request: Request) {
  return handle(async () => {
    const store = kv();
    const b = await body(request);
    const access = await callOf(store, request, b);
    if (!access) return json({ error: 'This call link is not valid.' }, 404);
    if (!PAIRS.includes(b.pair as Pair)) return json({ error: `pair: one of ${PAIRS.join(', ')}` }, 400);
    const { call } = access;
    if (call.request && call.request.status !== 'done') return json({ error: 'an interpreter is already requested' }, 409);
    call.request = { pair: b.pair as Pair, status: 'searching', interpreterId: '', offeredAt: 0, declined: [] };
    await store.append('requests', call.id);
    await advance(store, call);
    await tellCallers(call, 'searching', { pair: b.pair });
    return json({ status: call.request.status });
  });
}
