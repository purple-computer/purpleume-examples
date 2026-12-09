import { handle, json } from '@/lib/http';
import type { Role } from '@/lib/roles';
import { cookieHeader } from '@/lib/session';
import { kv } from '@/lib/kv';
import { clientIp, presenterPasscode, tooManyTries, type Session } from '@/lib/webinar';

// POST /api/join {"name", "passcode"?}: signs the visitor in for this webinar.
// With the presenter passcode they present; without one they attend.
export async function POST(request: Request) {
  return handle(async () => {
    const body = (await request.json().catch(() => null)) as { name?: unknown; passcode?: unknown } | null;
    const name = typeof body?.name === 'string' ? body.name.trim().slice(0, 40) : '';
    if (!name) return json({ error: 'enter your name' }, 400);
    const passcode = typeof body?.passcode === 'string' ? body.passcode : '';
    if (passcode && !presenterPasscode(passcode)) {
      if (await tooManyTries(kv(), clientIp(request))) return json({ error: 'too many tries, wait ten minutes' }, 429);
      return json({ error: 'wrong presenter passcode' }, 403);
    }

    const role: Role = passcode ? 'presenter' : 'attendee';
    const session: Session = { id: crypto.randomUUID().slice(0, 13), name, role };
    return json({ role, name }, 200, { 'set-cookie': cookieHeader(session) });
  });
}
