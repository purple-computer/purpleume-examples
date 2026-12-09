import { handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';
import { memberOf } from '@/lib/people';
import { doorOf, EARLY_MS, listSessions } from '@/lib/salon';

// GET /api/me: the member and the session calendar.
export async function GET(request: Request) {
  return handle(async () => {
    const member = await memberOf(request);
    if (!member) return json({ error: 'open your member link first' }, 401);
    const now = Date.now();
    const sessions = (await listSessions(kv())).filter((s) => doorOf(s, now) !== 'over');
    return json({
      name: member.name,
      active: member.active,
      now,
      earlyMs: EARLY_MS,
      sessions: sessions.map((s) => ({ id: s.id, title: s.title, start: s.start, minutes: s.minutes, door: doorOf(s, now) })),
    });
  });
}
