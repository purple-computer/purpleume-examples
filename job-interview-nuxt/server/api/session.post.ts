import { cleanText } from '../lib/interviews';
import { passcodeOk } from '../lib/session';

// POST /api/session {"name", "passcode"}: sign in as an interviewer.
export default defineInterviewHandler(async (event) => {
  const body = ((await jsonBody(event)) ?? {}) as Record<string, unknown>;
  const name = cleanText(body.name, 60);
  if (!name) return answer(event, { status: 400, body: { error: 'name: 1 to 60 characters' } });
  if (!passcodeOk(apiSecret(), interviewerPasscode(), body.passcode)) return answer(event, { status: 403, body: { error: 'wrong passcode' } });
  signIn(event, name);
  return { name };
});
