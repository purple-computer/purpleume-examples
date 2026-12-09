import { body, handle, json, passcodeMatches } from '@/lib/http';
import { newMeetingId } from '@/lib/meetings';

// POST /api/meetings { passcode }: a new meeting link. The passcode stands in
// for your sign-in: in your app, signed-in users create meetings.
export async function POST(request: Request) {
  return handle(async () => {
    if (!passcodeMatches('HOST_PASSCODE', (await body(request)).passcode)) return json({ error: 'wrong passcode' }, 403);
    const id = newMeetingId();
    return json({ id, path: `/m/${id}` });
  });
}
