import { callById, interpreterToken } from '@/lib/calls';
import { handle, json } from '@/lib/http';
import { currentInterpreter } from '@/lib/interpreters';
import { kv } from '@/lib/kv';

// POST /api/interpreter/token: a fresh token for the call the interpreter accepted (reconnects).
export async function POST(request: Request) {
  return handle(async () => {
    const store = kv();
    const who = await currentInterpreter(store, request);
    if (!who) return json({ error: 'sign in first' }, 401);
    const call = who.busy ? await callById(store, who.busy) : null;
    const token = call ? interpreterToken(call, who) : null;
    if (!token) return json({ error: 'you are not in a call' }, 403);
    return json({ token });
  });
}
