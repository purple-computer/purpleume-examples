import { peerOf } from '@/lib/store';
import { callIdFrom, handle, json, requireUser, store, view } from '@/lib/server';

// POST /api/call/end { "id": "call-..." }: cancel (the caller, while it
// rings), decline (the person called, while it rings) or hang up. The other
// side learns it from GET /api/call, or from the room when they are in it.
export async function POST(request: Request) {
  return handle(async () => {
    const me = await requireUser();
    if (me instanceof Response) return me;
    const id = await callIdFrom(request);
    if (!id) return json({ error: 'no such call' }, 404);

    const call = await store().get(id);
    if (!call || !peerOf(call, me.id)) return json({ error: 'no such call' }, 404);
    if (call.state === 'ended') return json({ call: view(call, me) });

    const reason = call.state === 'active' ? 'hung_up' : call.caller === me.id ? 'canceled' : 'declined';
    return json({ call: view(await store().end(id, reason, me.id), me) });
  });
}
