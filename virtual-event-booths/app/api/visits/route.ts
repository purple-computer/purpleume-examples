import type { Session } from '@/lib/event';
import { handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';
import { sessionOf } from '@/lib/session';
import { visits } from '@/lib/visits';

// GET /api/visits: visits and unique visitors per booth, from webhooks. For
// booth staff and speakers.
export async function GET(request: Request) {
  return handle(async () => {
    const session = sessionOf<Session>(request);
    if (!session) return json({ error: 'join first' }, 401);
    if (session.role === 'attendee') return json({ error: 'for booth staff' }, 403);
    return json({ booths: await visits(kv()) });
  });
}
