import { handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';
import { cookieHeader } from '@/lib/session';
import { clientIp, tooManyTries, venuePasscode, type Session } from '@/lib/wedding';

// POST /api/venue {"passcode"}: the venue camera page and the couple's
// keepsake page sign in with VENUE_PASSCODE.
export async function POST(request: Request) {
  return handle(async () => {
    const body = (await request.json().catch(() => null)) as { passcode?: unknown } | null;
    if (typeof body?.passcode !== 'string' || !venuePasscode(body.passcode)) {
      if (await tooManyTries(kv(), clientIp(request))) return json({ error: 'too many tries, wait ten minutes' }, 429);
      return json({ error: 'wrong venue passcode' }, 403);
    }
    const session: Session = { kind: 'venue' };
    return json({ ok: true }, 200, { 'set-cookie': cookieHeader(session) });
  });
}
