import { handle, json } from '@/lib/http';
import { cleanScorecard, getInterview, save } from '@/lib/interviews';
import { kv } from '@/lib/kv';
import { interviewerOf } from '@/lib/session';

// PUT /api/interviews/<id>/scorecard {"scores", "notes"}: the signed-in
// interviewer's own scorecard. The candidate has no way to read it.
export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const interviewer = interviewerOf(request);
    if (!interviewer) return json({ error: 'sign in first' }, 401);
    const interview = await getInterview(kv(), (await params).id);
    if (!interview) return json({ error: 'no such interview' }, 404);
    const card = cleanScorecard(await request.json().catch(() => null), interviewer.name);
    if (!card) return json({ error: 'scores: 1 to 5 for known criteria; notes: up to 5,000 characters' }, 400);
    // Read again just before writing: other interviewers save their own cards meanwhile.
    const fresh = (await getInterview(kv(), interview.id)) ?? interview;
    await save(kv(), { ...fresh, scorecards: { ...fresh.scorecards, [interviewer.id]: card } });
    return json({ savedAt: card.updatedAt });
  });
}
