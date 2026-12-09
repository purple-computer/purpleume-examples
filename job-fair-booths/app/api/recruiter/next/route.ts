import { callNext, open, talks, visitorOf } from '@/lib/fair';
import { handle, json } from '@/lib/http';

// POST /api/recruiter/next: start a talk with the first candidate in line who
// is not talking at another booth. The talk gets a room of its own.
export async function POST(request: Request) {
  return handle(async () => {
    const r = visitorOf(request);
    if (r?.role !== 'recruiter') return json({ error: 'recruiters only' }, 403);
    if ((await talks()).some((t) => open(t) && t.recruiter === r.id)) return json({ error: 'end your talk first' }, 409);
    const talk = await callNext(r);
    if (!talk) return json({ error: 'nobody in line can talk now' }, 409);
    return json({ talk: { id: talk.id, candidate: talk.candidateName, endsAt: talk.endsAt } });
  });
}
