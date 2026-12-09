import { BOOTHS, candidate, line, open, talks, visitorOf } from '@/lib/fair';
import { handle, json } from '@/lib/http';
import { expire } from '@/lib/talks';

// GET /api/hall: the booths with the length of each line and, for a signed-in
// candidate, their place in each line and the talk a recruiter started with them.
export async function GET(request: Request) {
  return handle(async () => {
    await expire();
    const visitor = visitorOf(request);
    const me = visitor?.role === 'candidate' ? await candidate(visitor.id) : null;
    const lines = await Promise.all(BOOTHS.map((b) => line(b.id)));
    const talk = me ? (await talks()).find((t) => open(t) && t.candidate === me.id) : undefined;
    return json({
      me: me && { name: me.name, field: me.field },
      booths: BOOTHS.map((b, i) => ({ ...b, waiting: lines[i].length, place: me ? lines[i].indexOf(me.id) + 1 : 0 })),
      talk: talk && { company: BOOTHS.find((b) => b.id === talk.booth)!.company, recruiter: talk.recruiterName, endsAt: talk.endsAt },
      now: Date.now(),
    });
  });
}
