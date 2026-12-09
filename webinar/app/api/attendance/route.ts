import { handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';
import { sessionOf } from '@/lib/session';
import { attendance } from '@/lib/attendance';
import { roomName, type Session } from '@/lib/webinar';

// GET /api/attendance: who joined and left, from the webhook. Presenters only.
export async function GET(request: Request) {
  return handle(async () => {
    const session = sessionOf<Session>(request);
    if (!session) return json({ error: 'join first' }, 401);
    if (session.role !== 'presenter') return json({ error: 'presenters only' }, 403);
    return json(await attendance(kv(), roomName()));
  });
}
