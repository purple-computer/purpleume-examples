import { boothOf, candidate, line, open, talks, visitorOf } from '@/lib/fair';
import { handle, json } from '@/lib/http';
import { expire } from '@/lib/talks';

// GET /api/recruiter: the booth's line, the recruiter's talk and the booth's
// finished talks with their notes. The console asks every few seconds.
export async function GET(request: Request) {
  return handle(async () => {
    const r = visitorOf(request);
    if (r?.role !== 'recruiter') return json({ error: 'recruiters only' }, 403);
    await expire();
    const booth = boothOf(r.booth)!;
    const all = await talks();
    const busy = new Set(all.filter(open).map((t) => t.candidate));
    const waiting = await Promise.all((await line(booth.id)).map(candidate));
    return json({
      booth: { id: booth.id, company: booth.company, minutes: booth.minutes },
      me: r.name,
      line: waiting.filter((c) => c !== null).map((c) => ({ name: c.name, field: c.field, inTalk: busy.has(c.id) })),
      talk: all.find((t) => open(t) && t.recruiter === r.id) ?? null,
      finished: all.filter((t) => !open(t) && t.booth === booth.id).slice(-20).reverse(),
      now: Date.now(),
    });
  });
}
