import { appointments, book, clean, lawyerOf, visitorOf } from '@/lib/firm';
import { body, handle, json } from '@/lib/http';

// GET /api/appointments: the signed-in client's own appointments.
export async function GET(request: Request) {
  return handle(async () => {
    const v = visitorOf(request);
    if (v?.role !== 'client') return json({ me: null, appointments: [] });
    const mine = (await appointments()).filter((a) => a.client === v.id);
    return json({
      me: { name: v.name },
      appointments: mine.map(({ id, lawyer, area, start, end, status }) => ({ id, lawyer: lawyerOf(lawyer)!.name, area, start, end, status })),
    });
  });
}

// POST /api/appointments { lawyer, area, start, matter }: books a slot. The
// appointment waits for the firm's review (your conflict check).
export async function POST(request: Request) {
  return handle(async () => {
    const v = visitorOf(request);
    if (v?.role !== 'client') return json({ error: 'sign in first' }, 401);
    const input = await body(request);
    const lawyer = lawyerOf(input.lawyer);
    const area = String(input.area ?? '');
    const matter = clean(input.matter, 2000, true);
    if (!lawyer || !(lawyer.areas as readonly string[]).includes(area)) return json({ error: 'choose a practice area and a lawyer for it' }, 400);
    if (!matter) return json({ error: 'describe your matter in a few lines' }, 400);
    const result = await book({ lawyer: lawyer.id, area, start: Number(input.start), client: v.id, clientName: v.name, matter });
    if (typeof result === 'string') return json({ error: result }, 409);
    return json({ id: result.id, status: result.status }, 201);
  });
}
