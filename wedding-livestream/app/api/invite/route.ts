import { householdFor } from '@/lib/guests';
import { handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';
import { cookieHeader } from '@/lib/session';
import { clientIp, tooManyTries, type Session } from '@/lib/wedding';

// POST /api/invite {"code", "names"}: a guest opens their invitation. The
// code says which household they are; the names are who is watching. Both go
// into a signed cookie, which the token and guest book routes trust.
export async function POST(request: Request) {
  return handle(async () => {
    const body = (await request.json().catch(() => null)) as { code?: unknown; names?: unknown } | null;
    const names = typeof body?.names === 'string' ? body.names.trim().slice(0, 80) : '';
    if (!names) return json({ error: 'enter the names of the people watching' }, 400);
    const household = typeof body?.code === 'string' ? householdFor(body.code) : null;
    if (!household) {
      if (await tooManyTries(kv(), clientIp(request))) return json({ error: 'too many tries, wait ten minutes' }, 429);
      return json({ error: 'this invitation code is not on the guest list' }, 403);
    }
    const id = crypto.randomUUID().replaceAll('-', '').slice(0, 8);
    const session: Session = { kind: 'guest', id, household: household.id, names };
    return json({ household: household.name, names }, 200, { 'set-cookie': cookieHeader(session) });
  });
}
