import { callIdFrom, handle, json, limited, mint, requireUser, store } from '@/lib/server';

// POST /api/token { "id": "call-..." }: a connection token for the room of a
// call. Only the two people in the call get one, and only once it has been
// answered. The SDK asks again (getToken) when it has to reconnect.
export async function POST(request: Request) {
  return handle(async () => {
    const me = await requireUser();
    if (me instanceof Response) return me;
    const slow = await limited(request, me.id, 'token', 30, 60);
    if (slow) return slow;
    const id = await callIdFrom(request);
    if (!id) return json({ error: 'no such call' }, 404);

    const call = await store().get(id);
    if (!call || (call.caller !== me.id && call.callee !== me.id)) return json({ error: 'no such call' }, 404);
    if (call.state !== 'active') return json({ error: `the call is ${call.state}` }, 409);
    return json({ token: mint(call.id, me) });
  });
}
