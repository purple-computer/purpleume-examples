import { handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';
import { notFound, rest } from '@/lib/purpleume';
import { fileReport } from '@/lib/reports';
import { isRoomName, REASONS, type Reason } from '@/lib/rules';
import { sessionOf } from '@/lib/session';
import { identityOf, type User } from '@/lib/users';

// POST /api/report {"room", "identity", "reason", "comment"}: a participant
// reports another one. The server checks with the REST API that both are in
// that room right now, so nobody can report someone they never met.
export async function POST(request: Request) {
  return handle(async () => {
    const user = sessionOf<User>(request);
    if (!user) return json({ error: 'join first' }, 401);
    const body = (await request.json().catch(() => null)) as Partial<Record<'room' | 'identity' | 'reason' | 'comment', unknown>> | null;
    const reason = typeof body?.reason === 'string' && body.reason in REASONS ? (body.reason as Reason) : null;
    if (!isRoomName(body?.room) || typeof body?.identity !== 'string' || !reason) return json({ error: 'send {"room", "identity", "reason", "comment"}' }, 400);
    const reporter = identityOf(user);
    if (body.identity === reporter) return json({ error: 'you cannot report yourself' }, 400);
    // Too many reports from one person are noise; ten an hour is plenty.
    if ((await kv().incr(`report-count:${reporter}:${Math.floor(Date.now() / 3_600_000)}`, 3600)) > 10) return json({ error: 'too many reports, try later' }, 429);

    let people;
    try {
      people = (await rest().participants.list(body.room)).data;
    } catch (err) {
      if (notFound(err)) return json({ error: 'that room is not open' }, 404);
      throw err;
    }
    const reported = people.find((p) => p.identity === body.identity);
    if (!reported || !people.some((p) => p.identity === reporter)) return json({ error: 'both of you must be in the room' }, 404);

    const comment = typeof body.comment === 'string' ? body.comment.trim().slice(0, 500) : '';
    const result = await fileReport(kv(), rest(), { room: body.room, reporter, reported: reported.identity, reason, comment, at: Date.now() }, reported.name);
    return json(result);
  });
}
