import { handle, json } from '@/lib/http';
import { candidateKey, cleanText, create, newInterview } from '@/lib/interviews';
import { kv } from '@/lib/kv';
import { interviewerOf } from '@/lib/session';

// POST /api/interviews {"candidateName", "position"}: schedule an interview.
// The answer carries the candidate's link; the key in it is not stored.
export async function POST(request: Request) {
  return handle(async () => {
    if (!interviewerOf(request)) return json({ error: 'sign in first' }, 401);
    const body = await request.json().catch(() => null);
    const candidateName = cleanText(body?.candidateName, 80);
    const position = cleanText(body?.position, 80);
    if (!candidateName || !position) return json({ error: 'candidate name and position: 1 to 80 characters' }, 400);
    const interview = newInterview(candidateName, position);
    await create(kv(), interview);
    return json({ id: interview.id, candidateLink: `/i/${interview.id}#k=${candidateKey(interview)}` });
  });
}
