import { boothOf, candidate, joinLine, leaveLine, visitorOf } from '@/lib/fair';
import { body, handle, json } from '@/lib/http';

// POST /api/lines { booth, join }: join or leave a booth's line.
export async function POST(request: Request) {
  return handle(async () => {
    const visitor = visitorOf(request);
    if (visitor?.role !== 'candidate' || !(await candidate(visitor.id))) return json({ error: 'sign in first' }, 401);
    const input = await body(request);
    const booth = boothOf(input.booth);
    if (!booth) return json({ error: 'no such booth' }, 400);
    if (input.join === false) {
      await leaveLine(booth.id, visitor.id);
      return json({ booth: booth.id, joined: false });
    }
    const error = await joinLine(booth.id, visitor.id);
    if (error) return json({ error }, 409);
    return json({ booth: booth.id, joined: true });
  });
}
