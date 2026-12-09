import { callById, release } from '@/lib/calls';
import { handle, json } from '@/lib/http';
import { currentInterpreter } from '@/lib/interpreters';
import { kv } from '@/lib/kv';

// POST /api/interpreter/leave: the interpreter left the call on their own.
export async function POST(request: Request) {
  return handle(async () => {
    const store = kv();
    const who = await currentInterpreter(store, request);
    if (!who) return json({ error: 'sign in first' }, 401);
    const call = who.busy ? await callById(store, who.busy) : null;
    if (call?.request?.interpreterId === who.id) await release(store, call, false);
    else await store.set(`interpreter:${who.id}`, { ...who, busy: '' });
    return json({ ok: true });
  });
}
