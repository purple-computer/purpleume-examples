import { body, cleanName, handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';
import { book } from '@/lib/slots';

const REFUSED = { missing: [404, 'no such slot'], over: [410, 'this slot is over'], taken: [409, 'someone has just booked this slot'] } as const;

// POST /api/bookings { slotId, parentName, childName }: books a free slot and
// answers the parent's link. Send it by email in your app.
export async function POST(request: Request) {
  return handle(async () => {
    const b = await body(request);
    const parentName = cleanName(b.parentName);
    const childName = cleanName(b.childName);
    if (!parentName || !childName || typeof b.slotId !== 'string') return json({ error: 'pick a slot and enter both names' }, 400);
    const result = await book(kv(), b.slotId, { parentName, childName }, Date.now());
    if ('error' in result) {
      const [status, error] = REFUSED[result.error];
      return json({ error }, status);
    }
    return json({ path: `/b/${result.code}` }, 201);
  });
}
