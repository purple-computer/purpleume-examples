import { list } from '../lib/interviews';

// GET /api/interviews: the newest 200 interviews, for the start page. Panel members only.
export default defineInterviewHandler(async (event) => {
  if (!interviewerOf(event)) return answer(event, { status: 401, body: { error: 'sign in first' } });
  const interviews = await list(useKv());
  return interviews.map((i) => ({ id: i.id, candidateName: i.candidateName, position: i.position, consentAt: i.consentAt, finishedAt: i.finishedAt }));
});
