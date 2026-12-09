import { newMeetingId } from '../lib/meetings';
import { passcodeMatches } from '../lib/text';

// POST /api/meetings {"passcode"}: a new meeting link. The passcode stands in
// for your sign-in: in your app, signed-in users create meetings.
export default defineMeetingHandler(async (event) => {
  const body = await readBody<{ passcode?: unknown }>(event).catch(() => null);
  if (!passcodeMatches(hostPasscode(), body?.passcode)) {
    setResponseStatus(event, 403);
    return { error: 'wrong passcode' };
  }
  const id = newMeetingId(apiSecret());
  return { id, path: `/m/${id}` };
});
