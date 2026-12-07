import { callIdFrom, handle, json, requireUser, store, view } from '@/lib/server';

// POST /api/call/accept { "id": "call-..." }: the person called answers. Only
// they can, and only while it rings.
export async function POST(request: Request) {
  return handle(async () => {
    const me = await requireUser();
    if (me instanceof Response) return me;
    const id = await callIdFrom(request);
    if (!id) return json({ error: 'no such call' }, 404);

    const call = await store().accept(id, me.id);
    if (!call) return json({ error: 'the call is no longer ringing' }, 409);
    return json({ call: view(call, me) });
  });
}
