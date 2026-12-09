import { slotError } from '@/lib/rules';
import { closeEndedRoomsSoon, handle, isCoach, json, limited, store } from '@/lib/server';
import { newId } from '@/lib/store';
import { currency } from '@/lib/stripe';
import { coachSlots } from '@/lib/views';

// GET /api/coach/slots: every slot that has not ended, with its booking.
export async function GET(request: Request) {
  return handle(async () => {
    if (!(await isCoach())) return json({ error: 'sign in first' }, 401);
    const slow = await limited(request, null, 'coach', 120, 60);
    if (slow) return slow;
    closeEndedRoomsSoon();
    const now = Date.now();
    return json({ slots: coachSlots(await store().slots(now), currency(), now) });
  });
}

// POST /api/coach/slots {"start": "<ISO 8601>", "minutes": 30, "price": 3000}
// publishes a slot. The price is in cents.
export async function POST(request: Request) {
  return handle(async () => {
    if (!(await isCoach())) return json({ error: 'sign in first' }, 401);
    const slow = await limited(request, null, 'coach', 120, 60);
    if (slow) return slow;
    const body = await request.json().catch(() => ({}));
    const input = { start: Date.parse(String(body.start)), minutes: Number(body.minutes), price: Number(body.price) };
    const error = slotError(input, Date.now());
    if (error) return json({ error }, 400);
    const slot = { id: newId(), start: input.start, end: input.start + input.minutes * 60_000, price: input.price, bookingId: null };
    if ((await store().addSlot(slot)) === 'overlap') return json({ error: 'This slot overlaps another one.' }, 409);
    return json({ id: slot.id }, 201);
  });
}
