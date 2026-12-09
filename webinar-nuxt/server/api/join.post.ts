// POST /api/join {"name", "passcode"?}: signs the visitor in for this webinar.
// With the presenter passcode they present; without one they attend.
import { join } from '../lib/webinar';

export default defineWebinarHandler(
  async (event) => {
    const answer = await join(useKv(), webinarSettings().presenterPasscode, clientIp(event), await readBody(event).catch(() => null));
    if (answer.session) startSession(event, answer.session);
    return answer;
  },
  { session: false },
);
