import { visitorOf } from '@/lib/fair';
import { handle, json } from '@/lib/http';
import { endAndClose } from '@/lib/talks';

// POST /api/recruiter/end: ends the recruiter's talk and closes its room.
export async function POST(request: Request) {
  return handle(async () => {
    const r = visitorOf(request);
    if (r?.role !== 'recruiter') return json({ error: 'recruiters only' }, 403);
    const [ended] = await endAndClose((t) => t.recruiter === r.id);
    return json({ ended: ended?.candidateName ?? null });
  });
}
