import { isHost } from '@/lib/host';
import { body, handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';
import { drop } from '@/lib/show';

// POST /api/host/drop {"id"}: ends the caller's turn, on air or in line.
export async function POST(request: Request) {
  return handle(async () => {
    if (!isHost(request)) return json({ error: 'sign in as the host first' }, 401);
    const id = (await body(request)).id;
    if (typeof id !== 'string' || !(await drop(kv(), id))) return json({ error: 'no such caller' }, 404);
    return json({ ok: true });
  });
}
