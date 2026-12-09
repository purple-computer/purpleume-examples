import { saveNotes, visitorOf } from '@/lib/fair';
import { body, handle, json } from '@/lib/http';

// POST /api/recruiter/notes { talk, notes }: the recruiter's notes on a talk,
// during it or afterwards. Kept with the talk, for the company.
export async function POST(request: Request) {
  return handle(async () => {
    const r = visitorOf(request);
    if (r?.role !== 'recruiter') return json({ error: 'recruiters only' }, 403);
    const input = await body(request);
    const notes = typeof input.notes === 'string' ? input.notes.replace(/[\p{Cc}\p{Cf}]/gu, (c) => (c === '\n' ? c : ' ')).slice(0, 4000) : '';
    if (!(await saveNotes(String(input.talk ?? ''), r.id, notes))) return json({ error: 'not your talk' }, 404);
    return json({ saved: true });
  });
}
