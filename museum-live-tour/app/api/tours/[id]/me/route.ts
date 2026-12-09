import { speakers, tour, visitorIdentity, visitorOf } from '@/lib/tours';
import { handle, json } from '@/lib/http';

// GET /api/tours/<id>/me: the visitor's tour, and whether they were invited
// to speak (for a page that missed the invitation message).
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const t = await tour((await params).id);
    const v = visitorOf(request);
    if (!t) return json({ error: 'no such tour' }, 404);
    if (v?.role === 'guide') return json({ role: 'guide', title: t.title, start: t.start });
    if (v?.role !== 'visitor' || v.tour !== t.id) return json({ error: 'show your ticket for this tour first' }, 401);
    return json({ role: 'visitor', title: t.title, start: t.start, identity: visitorIdentity(v.seat), speaker: (await speakers(t.id)).includes(v.seat) });
  });
}
