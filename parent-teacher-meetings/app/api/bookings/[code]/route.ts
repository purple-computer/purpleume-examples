import { handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';
import { phaseOf, slotOfCode } from '@/lib/slots';

// GET /api/bookings/<code>: the parent's page asks this while it waits.
export async function GET(_request: Request, { params }: { params: Promise<{ code: string }> }) {
  return handle(async () => {
    const slot = await slotOfCode(kv(), (await params).code);
    if (!slot) return json({ error: 'this link is not valid' }, 404);
    const now = Date.now();
    return json({ start: slot.start, end: slot.end, now, phase: phaseOf(slot, now), child: slot.booking?.childName });
  });
}
