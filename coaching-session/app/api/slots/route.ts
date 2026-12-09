import { closeEndedRoomsSoon, handle, json, limited, store } from '@/lib/server';
import { currency } from '@/lib/stripe';
import { publicSlots } from '@/lib/views';

// GET /api/slots: the slots a client can book.
export async function GET(request: Request) {
  return handle(async () => {
    const slow = await limited(request, null, 'slots', 60, 60);
    if (slow) return slow;
    closeEndedRoomsSoon();
    const now = Date.now();
    return json({ slots: publicSlots(await store().slots(now), currency(), now) });
  });
}
