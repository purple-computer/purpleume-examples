import { handle, json } from '@/lib/http';
import { getInterview, isCandidateKey } from '@/lib/interviews';
import { kv } from '@/lib/kv';
import { tokenFor } from '@/lib/purpleume';
import { interviewerOf } from '@/lib/session';

// POST /api/interviews/<id>/token {"key"?}: a token for the interview's room.
// With the candidate's key: the candidate. Signed in: an interviewer. The
// page asks again on every reconnect.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    // purpleume:excerpt start
    const interview = await getInterview(kv(), (await params).id);
    if (!interview) return json({ error: 'no such interview' }, 404);
    if (interview.finishedAt) return json({ error: 'this interview has ended' }, 410);

    const body = await request.json().catch(() => ({}));
    const interviewer = interviewerOf(request);
    if (interviewer) {
      // Panel members: camera, microphone and panel chat.
      return json({ token: tokenFor(interview, { interviewer }), identity: interviewer.id, role: 'interviewer' });
    }
    if (isCandidateKey(interview, body?.key)) {
      // The candidate: camera and microphone, no messages. Panel chat is sent
      // with `to` the interviewers, so it never reaches this identity.
      return json({ token: tokenFor(interview, { candidate: true }), identity: `candidate-${interview.id}`, role: 'candidate', consentAt: interview.consentAt });
    }
    return json({ error: 'sign in, or open the link you were sent' }, 403);
    // purpleume:excerpt end
  });
}
