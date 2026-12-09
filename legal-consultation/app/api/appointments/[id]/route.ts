import { appointment, lawyerOf, partyOf, timeWindow, visitorOf } from '@/lib/firm';
import { handle, json } from '@/lib/http';

// GET /api/appointments/<id>: the appointment, for its client and its lawyer only.
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const a = await appointment((await params).id);
    const party = a && partyOf(visitorOf(request), a);
    if (!a || !party) return json({ error: 'no such appointment' }, 404);
    return json({ lawyer: lawyerOf(a.lawyer)!.name, area: a.area, start: a.start, end: a.end, status: a.status, window: timeWindow(a), you: party.lawyer ? 'lawyer' : 'client' });
  });
}
