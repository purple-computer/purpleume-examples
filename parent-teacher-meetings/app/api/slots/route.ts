import { handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';
import { listSlots, phaseOf } from '@/lib/slots';

// GET /api/slots: the free slots a parent can book. No names.
export async function GET() {
  return handle(async () => {
    const now = Date.now();
    const free = (await listSlots(kv())).filter((s) => !s.booking && phaseOf(s, now) !== 'over');
    return json({ slots: free.map((s) => ({ id: s.id, start: s.start, end: s.end })) });
  });
}
