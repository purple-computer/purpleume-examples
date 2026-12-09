// GET /api/attendance: who joined and left, from the webhooks. Presenters only.
import { attendance } from '../lib/attendance';

export default defineWebinarHandler(async (_event, session) => {
  if (session!.role !== 'presenter') return { status: 403, body: { error: 'presenters only' } };
  return { status: 200, body: await attendance(useKv(), webinarSettings().room) };
});
