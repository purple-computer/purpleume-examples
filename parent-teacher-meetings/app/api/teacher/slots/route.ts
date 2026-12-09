import { body, handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';
import { isTeacher } from '@/lib/people';
import { addSlots, currentSlot, listSlots, nextSlot, phaseOf } from '@/lib/slots';

// GET /api/teacher/slots: the evening, with the families and who is current.
export async function GET(request: Request) {
  return handle(async () => {
    if (!isTeacher(request)) return json({ error: 'teachers only' }, 401);
    const now = Date.now();
    const slots = await listSlots(kv());
    return json({
      now,
      current: currentSlot(slots, now)?.id ?? null,
      next: nextSlot(slots, now)?.id ?? null,
      slots: slots.map((s) => ({ id: s.id, start: s.start, end: s.end, booking: s.booking ?? null, phase: phaseOf(s, now) })),
    });
  });
}

// POST /api/teacher/slots { start, count }: adds back-to-back 10-minute slots.
export async function POST(request: Request) {
  return handle(async () => {
    if (!isTeacher(request)) return json({ error: 'teachers only' }, 401);
    const b = await body(request);
    const start = typeof b.start === 'string' ? Date.parse(b.start) : NaN;
    const count = Number(b.count);
    if (!Number.isFinite(start)) return json({ error: 'give the start as a date and time' }, 400);
    if (!Number.isInteger(count) || count < 1 || count > 36) return json({ error: 'give 1 to 36 slots' }, 400);
    return json({ added: (await addSlots(kv(), start, count)).length }, 201);
  });
}
