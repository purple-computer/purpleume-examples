import { handle, json } from '@/lib/http';
import { cookieHeader } from '@/lib/session';
import { kv } from '@/lib/kv';
import { clientIp, hostPasscode, tooManyTries, type Role, type Session } from '@/lib/shop';

// POST /api/join {"name", "passcode"?}: signs the visitor in for the show.
// With the host passcode they open the studio; without one they watch.
export async function POST(request: Request) {
  return handle(async () => {
    const body = (await request.json().catch(() => null)) as { name?: unknown; passcode?: unknown } | null;
    const name = typeof body?.name === 'string' ? body.name.trim().slice(0, 40) : '';
    if (!name) return json({ error: 'enter your name' }, 400);
    const passcode = typeof body?.passcode === 'string' ? body.passcode : '';
    if (passcode && !hostPasscode(passcode)) {
      if (await tooManyTries(kv(), clientIp(request))) return json({ error: 'too many tries, wait ten minutes' }, 429);
      return json({ error: 'wrong host passcode' }, 403);
    }

    const role: Role = passcode ? 'host' : 'viewer';
    const session: Session = { id: crypto.randomUUID().slice(0, 13), name, role };
    return json({ role, name }, 200, { 'set-cookie': cookieHeader(session) });
  });
}
