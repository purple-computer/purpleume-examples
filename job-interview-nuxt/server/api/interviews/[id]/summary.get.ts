import { getInterview, summary } from '../../../lib/interviews';

// GET /api/interviews/<id>/summary: every interviewer's scores and notes, and
// the recording. Panel members only.
export default defineInterviewHandler(async (event) => {
  if (!interviewerOf(event)) return answer(event, { status: 401, body: { error: 'sign in first' } });
  const interview = await getInterview(useKv(), interviewId(event));
  if (!interview) return answer(event, { status: 404, body: { error: 'no such interview' } });
  return {
    candidateName: interview.candidateName,
    position: interview.position,
    room: interview.room,
    consentAt: interview.consentAt,
    finishedAt: interview.finishedAt,
    recording: interview.recording,
    cards: Object.values(interview.scorecards),
    totals: summary(interview),
  };
});
