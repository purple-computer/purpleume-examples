import type { Profile } from '@/lib/exchange';
import { handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';
import type { Cue } from '@/lib/languages';
import { sessionOfLearner } from '@/lib/matcher';
import { notFound, rest } from '@/lib/purpleume';
import { sessionOf } from '@/lib/session';

/** A page's clock may run a little ahead of the server's. */
const SLACK_MS = 2000;

// POST /api/cue {"kind": "switch" | "end"}: both pages ask when their timer
// reaches half time or the end. The server checks its own clock, sends the
// cue to the room once, and at the end closes the room.
export async function POST(request: Request) {
  return handle(async () => {
    const me = sessionOf<Profile>(request);
    if (!me) return json({ error: 'fill in your profile first' }, 401);
    const body = (await request.json().catch(() => null)) as { kind?: unknown } | null;
    const kind = body?.kind === 'switch' || body?.kind === 'end' ? body.kind : null;
    if (!kind) return json({ error: 'send {"kind": "switch" | "end"}' }, 400);
    const s = await sessionOfLearner(kv(), me.id);
    if (!s) return json({ error: 'no session' }, 404);
    if (Date.now() + SLACK_MS < (kind === 'switch' ? s.switchAt : s.endAt)) return json({ error: 'too early' }, 409);

    // purpleume:excerpt start
    // Once per session and kind, whichever page asks first.
    if (!(await kv().add(`cue:${s.room}:${kind}`, 1, 3600))) return json({ sent: false });
    const cue: Cue = kind === 'switch' ? { kind, language: s.second } : { kind };
    try {
      // To both partners. A message from your server has no `from`, so the
      // pages accept cues only without one.
      await rest().rooms.sendMessage(s.room, { topic: 'cue', payload: JSON.stringify(cue) });
      // Time is up: close the room. Both pages get `disconnected` with
      // `room_closed`, and a new token for it is refused (see /api/token).
      if (kind === 'end') await rest().rooms.close(s.room);
    } catch (err) {
      // not_found: both have left already.
      if (!notFound(err)) throw err;
    }
    return json({ sent: true });
    // purpleume:excerpt end
  });
}
