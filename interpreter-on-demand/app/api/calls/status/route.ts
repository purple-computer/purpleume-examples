import { advance, callOf, interpreterById } from '@/lib/calls';
import { body, handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';

// POST /api/calls/status {"id" | "code"}: how the interpreter request goes.
export async function POST(request: Request) {
  return handle(async () => {
    const store = kv();
    const access = await callOf(store, request, await body(request));
    if (!access) return json({ error: 'This call link is not valid.' }, 404);
    const call = await advance(store, access.call);
    const r = call.request;
    const who = r?.interpreterId ? await interpreterById(store, r.interpreterId) : null;
    return json({ request: r ? { pair: r.pair, status: r.status, interpreter: r.status === 'joining' ? who?.name : undefined } : null, minutes: call.minutes });
  });
}
