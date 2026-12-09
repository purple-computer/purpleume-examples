import { handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';
import { rest } from '@/lib/purpleume';
import { decide, type Decision } from '@/lib/reports';
import { sessionOf } from '@/lib/session';
import { identityOf, type User } from '@/lib/users';

// POST /api/cases/decide {"identity", "decision": "ban" | "dismiss" | "warn", "days"?}:
// a staff decision on a case. Ban removes the person with ban from the rooms
// they were reported in and blocks new tokens for `days` (7 by default).
export async function POST(request: Request) {
  return handle(async () => {
    const staff = sessionOf<User>(request);
    if (!staff?.staff) return json({ error: 'staff only' }, 403);
    const body = (await request.json().catch(() => null)) as { identity?: unknown; decision?: unknown; days?: unknown } | null;
    const decision = ['ban', 'dismiss', 'warn'].includes(body?.decision as string) ? (body!.decision as Decision) : null;
    const days = typeof body?.days === 'number' && body.days > 0 && body.days <= 3650 ? body.days : 7;
    if (typeof body?.identity !== 'string' || !decision) return json({ error: 'send {"identity", "decision"}' }, 400);
    const c = await decide(kv(), rest(), body.identity, decision, identityOf(staff), days);
    if (!c) return json({ error: 'no such case' }, 404);
    return json({ case: c });
  });
}
