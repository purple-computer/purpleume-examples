import { setStatus, visitorOf } from '@/lib/firm';
import { body, handle, json } from '@/lib/http';

// POST /api/firm/review { id, decision: "confirm" | "decline" }: after your
// conflict check, the firm confirms or declines a pending appointment.
export async function POST(request: Request) {
  return handle(async () => {
    if (visitorOf(request)?.role !== 'lawyer') return json({ error: 'firm only' }, 403);
    const input = await body(request);
    const to = input.decision === 'confirm' ? 'confirmed' : input.decision === 'decline' ? 'declined' : null;
    if (!to) return json({ error: 'decision is confirm or decline' }, 400);
    const a = await setStatus(String(input.id ?? ''), ['pending'], to);
    if (!a) return json({ error: 'this appointment is not pending' }, 409);
    return json({ id: a.id, status: a.status });
  });
}
