import { callerToken, callOf } from '@/lib/calls';
import { body, cleanText, handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';

// POST /api/calls/token {"id"} for the host, {"code", "name"} for the guest.
export async function POST(request: Request) {
  return handle(async () => {
    const b = await body(request);
    const access = await callOf(kv(), request, b);
    if (!access) return json({ error: 'This call link is not valid.' }, 404);
    const name = access.role === 'host' ? 'Host' : cleanText(b.name, 30);
    if (!name) return json({ error: 'type your name' }, 400);
    return json({ token: callerToken(access.call, access.role, name), room: access.call.room });
  });
}
