import { clientIp, roleForPasscode, tooManyTries, type Session } from '@/lib/event';
import { handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';
import type { Role } from '@/lib/program';
import { cookieHeader } from '@/lib/session';

// POST /api/join {"name", "passcode"?}: the badge desk. Without a passcode the
// visitor attends; SPEAKER_PASSCODE makes a speaker, STAFF_PASSCODE booth staff.
// Replace it with your ticketing or sign-in.
export async function POST(request: Request) {
  return handle(async () => {
    const body = (await request.json().catch(() => null)) as { name?: unknown; passcode?: unknown } | null;
    const name = typeof body?.name === 'string' ? body.name.trim().slice(0, 40) : '';
    if (!name) return json({ error: 'enter your name' }, 400);
    const passcode = typeof body?.passcode === 'string' ? body.passcode : '';
    let role: Role = 'attendee';
    if (passcode) {
      const given = roleForPasscode(passcode);
      if (!given) {
        if (await tooManyTries(kv(), clientIp(request))) return json({ error: 'too many tries, wait ten minutes' }, 429);
        return json({ error: 'wrong passcode' }, 403);
      }
      role = given;
    }
    const session: Session = { id: crypto.randomUUID().slice(0, 13), name, role };
    return json({ role, name }, 200, { 'set-cookie': cookieHeader(session) });
  });
}
