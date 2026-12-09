import { attendance, clean, createTour, speakers, tours, visitorOf } from '@/lib/tours';
import { body, handle, json } from '@/lib/http';

// GET /api/guide/tours: the tours with their tickets, the visitors invited to
// speak and the attendance counted from webhooks.
export async function GET(request: Request) {
  return handle(async () => {
    if (visitorOf(request)?.role !== 'guide') return json({ error: 'staff only' }, 403);
    const all = await tours();
    return json({ tours: await Promise.all(all.map(async (t) => ({ ...t, speakers: await speakers(t.id), attendance: await attendance(t.room) }))) });
  });
}

// POST /api/guide/tours { title, start }: a new tour with its tickets.
export async function POST(request: Request) {
  return handle(async () => {
    if (visitorOf(request)?.role !== 'guide') return json({ error: 'staff only' }, 403);
    const input = await body(request);
    const title = clean(input.title, 80);
    const start = Number(input.start);
    if (!title || !Number.isFinite(start)) return json({ error: 'enter a title and a start time' }, 400);
    const t = await createTour(title, start);
    return json({ id: t.id }, 201);
  });
}
