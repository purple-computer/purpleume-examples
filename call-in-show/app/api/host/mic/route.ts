import { isHost } from '@/lib/host';
import { body, handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';
import { setMic } from '@/lib/show';

// POST /api/host/mic {"id", "muted"}: cuts or restores the on-air caller's microphone.
export async function POST(request: Request) {
  return handle(async () => {
    if (!isHost(request)) return json({ error: 'sign in as the host first' }, 401);
    const b = await body(request);
    if (typeof b.id !== 'string' || typeof b.muted !== 'boolean') return json({ error: 'id and muted, please' }, 400);
    if (!(await setMic(kv(), b.id, b.muted))) return json({ error: 'that caller is not on air' }, 404);
    return json({ ok: true });
  });
}
