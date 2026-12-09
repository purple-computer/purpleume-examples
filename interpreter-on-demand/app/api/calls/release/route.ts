import { callOf, release } from '@/lib/calls';
import { body, handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';

// POST /api/calls/release {"id" | "code"}: done with the interpreter; the call goes on.
export async function POST(request: Request) {
  return handle(async () => {
    const store = kv();
    const access = await callOf(store, request, await body(request));
    if (!access) return json({ error: 'This call link is not valid.' }, 404);
    if (!(await release(store, access.call, true))) return json({ error: 'no interpreter request to end' }, 404);
    return json({ minutes: access.call.minutes });
  });
}
