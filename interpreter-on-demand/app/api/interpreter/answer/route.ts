import { accept, advance, callById } from '@/lib/calls';
import { body, handle, json } from '@/lib/http';
import { currentInterpreter } from '@/lib/interpreters';
import { kv } from '@/lib/kv';

// POST /api/interpreter/answer {"callId", "accept"}: accept (and get a token) or decline the offer.
export async function POST(request: Request) {
  return handle(async () => {
    const store = kv();
    const who = await currentInterpreter(store, request);
    if (!who) return json({ error: 'sign in first' }, 401);
    const b = await body(request);
    const call = await callById(store, b.callId);
    const r = call?.request;
    if (!call || r?.status !== 'offered' || r.interpreterId !== who.id) return json({ error: 'this offer is no longer yours' }, 409);
    if (b.accept !== true) {
      r.declined.push(who.id);
      Object.assign(r, { status: 'searching', interpreterId: '' });
      await advance(store, call);
      return json({ declined: true });
    }
    const token = await accept(store, call, who);
    return json({ token, callId: call.id });
  });
}
