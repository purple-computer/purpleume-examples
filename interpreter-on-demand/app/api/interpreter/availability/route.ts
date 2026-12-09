import { saveInterpreter } from '@/lib/calls';
import { body, handle, json } from '@/lib/http';
import { currentInterpreter } from '@/lib/interpreters';
import { kv } from '@/lib/kv';

// POST /api/interpreter/availability {"available"}: on or off the list for new requests.
export async function POST(request: Request) {
  return handle(async () => {
    const store = kv();
    const who = await currentInterpreter(store, request);
    if (!who) return json({ error: 'sign in first' }, 401);
    const available = (await body(request)).available;
    if (typeof available !== 'boolean') return json({ error: 'available: true or false' }, 400);
    await saveInterpreter(store, { ...who, available });
    return json({ available });
  });
}
