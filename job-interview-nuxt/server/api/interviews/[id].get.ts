import { getInterview } from '../../lib/interviews';

// GET /api/interviews/<id>: the interviewer page's data, polled for the
// consent and recording state. Panel members only: the candidate has no
// route that reads scorecards.
export default defineInterviewHandler(async (event) => {
  const me = interviewerOf(event);
  if (!me) return answer(event, { status: 401, body: { error: 'sign in first' } });
  const interview = await getInterview(useKv(), interviewId(event));
  if (!interview) return answer(event, { status: 404, body: { error: 'no such interview' } });
  return {
    id: interview.id,
    candidateName: interview.candidateName,
    position: interview.position,
    consentAt: interview.consentAt,
    recording: interview.recording,
    finishedAt: interview.finishedAt,
    card: interview.scorecards[me.id] ?? null,
    recorderReady: recorderConfigured(),
  };
});
