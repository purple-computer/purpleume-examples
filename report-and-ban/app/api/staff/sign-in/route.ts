import { handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';
import { cookieHeader, sessionOf } from '@/lib/session';
import { adminPasscode, tooManyTries, type User } from '@/lib/users';

// POST /api/staff/sign-in {"passcode"}: staff open the review page.
export async function POST(request: Request) {
  return handle(async () => {
    const body = (await request.json().catch(() => null)) as { passcode?: unknown } | null;
    if (typeof body?.passcode !== 'string' || !adminPasscode(body.passcode)) {
      if (await tooManyTries(kv(), request)) return json({ error: 'too many tries, wait ten minutes' }, 429);
      return json({ error: 'wrong passcode' }, 403);
    }
    const old = sessionOf<User>(request);
    const user: User = { id: old?.id ?? crypto.randomUUID().slice(0, 13), name: old?.name ?? 'staff', staff: true };
    return json({ staff: true }, 200, { 'set-cookie': cookieHeader(user) });
  });
}
