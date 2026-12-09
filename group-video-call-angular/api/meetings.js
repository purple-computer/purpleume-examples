// POST /api/meetings {"passcode": "..."}: a new meeting link. The passcode
// stands in for your sign-in: in your app, signed-in users create meetings.
import { body, handle, json, newMeetingId, passcodeMatches } from './_lib.js';

/** @param {Request} request */
export async function POST(request) {
  return handle(async () => {
    if (!passcodeMatches('HOST_PASSCODE', (await body(request)).passcode)) return json({ error: 'wrong passcode' }, 403);
    const id = newMeetingId();
    return json({ id, path: `/m/${id}` });
  });
}
