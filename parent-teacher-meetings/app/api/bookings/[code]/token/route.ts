import { handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';
import { accessToken } from '@/lib/purpleume';
import { phaseOf, roomOf, slotOfCode, ttlFor } from '@/lib/slots';

// POST /api/bookings/<code>/token: the parent's token, only while the slot is open.
export async function POST(_request: Request, { params }: { params: Promise<{ code: string }> }) {
  return handle(async () => {
    // purpleume:excerpt start
    const slot = await slotOfCode(kv(), (await params).code);
    if (!slot?.booking) return json({ error: 'this link is not valid' }, 404);
    const now = Date.now();
    const phase = phaseOf(slot, now);
    // The wait screen is this check: before the slot starts (unless the
    // teacher let the family in early) there is no token, and none after.
    if (phase === 'early') return json({ error: 'your slot has not started yet', start: slot.start }, 409);
    if (phase === 'over') return json({ error: 'your slot is over' }, 410);

    const token = accessToken().mint({
      room: roomOf(slot), // one room per slot
      identity: `parent-${slot.id}`,
      name: `${slot.booking.parentName} (${slot.booking.childName})`,
      // Until the end of the slot: a reconnect after it gets no new token.
      ttl: ttlFor(slot, now),
      grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false },
    });
    return json({ token, end: slot.end });
    // purpleume:excerpt end
  });
}
