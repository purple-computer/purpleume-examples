import { isHost } from '@/lib/host';
import { body, handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';
import { putOnAir } from '@/lib/show';

// POST /api/host/on-air {"id"}: puts a waiting caller on air.
export async function POST(request: Request) {
  return handle(async () => {
    if (!isHost(request)) return json({ error: 'sign in as the host first' }, 401);
    const id = (await body(request)).id;
    const result = typeof id === 'string' ? await putOnAir(kv(), id) : 'not_waiting';
    if (result === 'busy') return json({ error: 'drop the caller on air first' }, 409);
    if (result === 'not_waiting') return json({ error: 'that caller is not waiting any more' }, 404);
    return json({ ok: true });
  });
}
