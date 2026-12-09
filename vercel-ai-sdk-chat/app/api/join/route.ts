import { handle, json } from '@/lib/http';
import { counter } from '@/lib/limits';
import { cookieHeader } from '@/lib/session';
import { clientIp, identityOf, teamPasscode, type Session } from '@/lib/team';

// POST /api/join {"name", "passcode"}: signs the visitor in to the team room.
// The token and assistant routes read who the visitor is from this cookie.
export async function POST(request: Request) {
  return handle(async () => {
    const body = (await request.json().catch(() => null)) as { name?: unknown; passcode?: unknown } | null;
    const name = typeof body?.name === 'string' ? body.name.trim().slice(0, 40) : '';
    if (!name) return json({ error: 'enter your name' }, 400);
    const passcode = typeof body?.passcode === 'string' ? body.passcode : '';
    if (!teamPasscode(passcode)) {
      // Wrong passcodes are limited per address.
      const ok = await counter().hit(`tries:${clientIp(request) || 'unknown'}`, 10, 600);
      if (!ok) return json({ error: 'too many tries, wait ten minutes' }, 429);
      return json({ error: 'wrong passcode' }, 403);
    }
    const session: Session = { id: crypto.randomUUID().slice(0, 13), name };
    return json({ name, identity: identityOf(session) }, 200, { 'set-cookie': cookieHeader(session) });
  });
}
