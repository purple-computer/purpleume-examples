import { clean, redeem, type Visitor } from '@/lib/tours';
import { body, handle, json } from '@/lib/http';
import { cookieHeader } from '@/lib/session';

// POST /api/tickets { code, name }: a ticket holder signs in for their tour.
export async function POST(request: Request) {
  return handle(async () => {
    const input = await body(request);
    const found = await redeem(String(input.code ?? ''));
    if (!found) return json({ error: 'this ticket code is not valid' }, 404);
    const visitor: Visitor = { role: 'visitor', tour: found.tour.id, seat: found.seat, name: clean(input.name, 40) || `Visitor ${found.seat}` };
    return json({ tour: found.tour.id, title: found.tour.title, start: found.tour.start }, 201, { 'set-cookie': cookieHeader(visitor) });
  });
}
