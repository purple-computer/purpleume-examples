import { handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';
import { isTeacher } from '@/lib/people';
import { rest } from '@/lib/purpleume';
import { currentSlot, listSlots, nextSlot } from '@/lib/slots';
import { next } from '@/lib/tick';

// POST /api/teacher/next: ends the current meeting and lets the next booked
// family in, even before their slot starts.
export async function POST(request: Request) {
  return handle(async () => {
    if (!isTeacher(request)) return json({ error: 'teachers only' }, 401);
    const now = Date.now();
    const slots = await listSlots(kv());
    const current = currentSlot(slots, now)?.id;
    const following = nextSlot(slots, now)?.id;
    await next(kv(), rest(), current, following, now);
    return json({ ended: current ?? null, opened: following ?? null });
  });
}
