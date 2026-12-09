import { open, recruiterIdentity, talks, visitorOf } from '@/lib/fair';
import { handle, json } from '@/lib/http';
import { accessToken } from '@/lib/purpleume';

// POST /api/recruiter/token: the recruiter's token for their current talk.
export async function POST(request: Request) {
  return handle(async () => {
    const r = visitorOf(request);
    if (r?.role !== 'recruiter') return json({ error: 'recruiters only' }, 403);
    const talk = (await talks()).find((t) => open(t) && t.recruiter === r.id);
    if (!talk) return json({ error: 'call the next candidate first' }, 409);
    // The room is the talk's own, so one conversation never runs into the
    // next, and each webhook names exactly one talk.
    const token = accessToken().mint({
      room: talk.room,
      identity: recruiterIdentity(r.id),
      name: `${r.name} (${talk.booth})`,
      ttl: 120,
      grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false },
    });
    return json({ token, endsAt: talk.endsAt });
  });
}
