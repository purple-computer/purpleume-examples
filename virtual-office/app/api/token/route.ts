import { body, handle, json } from '@/lib/http';
import { teamByName, teamToken } from '@/lib/office';
import { person } from '@/lib/session';

// POST /api/token {"team"}: a token for that team's room, for a signed-in person.
export async function POST(request: Request) {
  return handle(async () => {
    const who = person(request);
    if (!who) return json({ error: 'sign in first' }, 401);
    const team = teamByName((await body(request)).team);
    if (!team) return json({ error: 'no such team' }, 404);
    return json({ token: teamToken(team, who) });
  });
}
