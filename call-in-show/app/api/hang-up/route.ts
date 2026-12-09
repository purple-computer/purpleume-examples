import { handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';
import { drop, viewerId } from '@/lib/show';

// POST /api/hang-up: the caller leaves the line, or the air.
export async function POST(request: Request) {
  return handle(async () => {
    const id = viewerId(request);
    if (!id) return json({ error: 'open the show page first' }, 401);
    return json({ dropped: await drop(kv(), id) });
  });
}
