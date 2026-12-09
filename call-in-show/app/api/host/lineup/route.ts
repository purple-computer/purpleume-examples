import { isHost } from '@/lib/host';
import { handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';
import { lineup } from '@/lib/show';

// GET /api/host/lineup: the callers waiting and the caller on air.
export async function GET(request: Request) {
  return handle(async () => {
    if (!isHost(request)) return json({ error: 'sign in as the host first' }, 401);
    return json(await lineup(kv()));
  });
}
