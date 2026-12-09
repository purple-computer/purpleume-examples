// GET /api/attendance: who joined and left, from the webhooks. Presenters only.
import { handle, json, roomName, sessionOf } from './_lib.js';
import { attendance } from './_attendance.js';
import { kv } from './_kv.js';

export async function GET(request) {
  return handle(async () => {
    const session = sessionOf(request);
    if (!session) return json({ error: 'join first' }, 401);
    if (session.role !== 'presenter') return json({ error: 'presenters only' }, 403);
    return json(await attendance(kv(), roomName()));
  });
}
