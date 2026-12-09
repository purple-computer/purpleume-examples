import { appointments, freeSlots, lawyerOf } from '@/lib/firm';
import { handle, json } from '@/lib/http';

// GET /api/slots?lawyer=okafor: the lawyer's free half hours.
export async function GET(request: Request) {
  return handle(async () => {
    const lawyer = lawyerOf(new URL(request.url).searchParams.get('lawyer'));
    if (!lawyer) return json({ error: 'no such lawyer' }, 400);
    return json({ slots: freeSlots(lawyer.id, await appointments()) });
  });
}
