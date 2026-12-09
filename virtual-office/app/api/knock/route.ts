import { body, cleanText, handle, json } from '@/lib/http';
import { knock, teamByName } from '@/lib/office';
import { person } from '@/lib/session';

// POST /api/knock {"team", "to", "text"}: a short note to one person inside a team room.
export async function POST(request: Request) {
  return handle(async () => {
    const who = person(request);
    if (!who) return json({ error: 'sign in first' }, 401);
    const b = await body(request);
    const team = teamByName(b.team);
    const text = cleanText(b.text, 140) || 'May I come in?';
    if (!team || typeof b.to !== 'string' || !b.to) return json({ error: 'team and to, please' }, 400);
    if (!(await knock(team, b.to, who, text))) return json({ error: 'they are not in that room any more' }, 404);
    return json({ ok: true });
  });
}
