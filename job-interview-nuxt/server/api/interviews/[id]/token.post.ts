import { getInterview } from '../../../lib/interviews';
import { interviewToken } from '../../../lib/tokens';

// POST /api/interviews/<id>/token {"key"?}: a token for the interview's room.
// With the candidate's key: the candidate. Signed in: an interviewer. The
// page asks again (getToken) on every reconnect.
export default defineInterviewHandler(async (event) => {
  const interview = await getInterview(useKv(), interviewId(event));
  const body = ((await jsonBody(event)) ?? {}) as Record<string, unknown>;
  return answer(event, interviewToken(useAccessToken(), apiSecret(), interview, interviewerOf(event), body.key));
});
