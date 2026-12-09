import { appointment, visitorOf } from '@/lib/firm';
import { endAppointment } from '@/lib/close';
import { handle, json } from '@/lib/http';

// POST /api/appointments/<id>/end: the appointment's lawyer ends the consultation.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const a = await appointment((await params).id);
    const v = visitorOf(request);
    if (!a || v?.role !== 'lawyer' || v.lawyer !== a.lawyer) return json({ error: 'only the appointment\'s lawyer can end it' }, 403);
    const ended = await endAppointment(a.id);
    return json({ ended: Boolean(ended) });
  });
}
