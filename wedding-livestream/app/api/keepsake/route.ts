import { HOUSEHOLDS } from '@/lib/guests';
import { entries } from '@/lib/guestbook';
import { handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';
import { sessionOf } from '@/lib/session';
import { roomName, type Session } from '@/lib/wedding';
import { watched } from '@/lib/watched';

// GET /api/keepsake: for the couple. Every guest book entry and the
// households who watched (from the participant.joined webhook).
export async function GET(request: Request) {
  return handle(async () => {
    if (sessionOf<Session>(request)?.kind !== 'venue') return json({ error: 'sign in with the venue passcode' }, 403);
    const visits = await watched(kv(), roomName());
    return json({
      entries: await entries(kv(), roomName()),
      watched: visits.map((v) => ({ ...v, household: HOUSEHOLDS.find((h) => h.id === v.household)?.name ?? v.household })),
    });
  });
}
