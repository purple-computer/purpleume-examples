import { candidateIdentity, open, talks, visitorOf } from '@/lib/fair';
import { handle, json } from '@/lib/http';
import { accessToken } from '@/lib/purpleume';

// POST /api/talk/token: the candidate's token for the talk a recruiter
// started with them. No talk, no token: standing in a line is not enough.
export async function POST(request: Request) {
  return handle(async () => {
    // purpleume:excerpt start
    const visitor = visitorOf(request);
    if (visitor?.role !== 'candidate') return json({ error: 'sign in first' }, 401);
    // The talk a recruiter started with this candidate, in a room of its own.
    const talk = (await talks()).find((t) => open(t) && t.candidate === visitor.id);
    if (!talk) return json({ error: 'no recruiter has called you yet' }, 409);
    if (Date.now() >= talk.endsAt) return json({ error: 'the time for this talk is up' }, 410);
    const token = accessToken().mint({
      room: talk.room,
      identity: candidateIdentity(visitor.id),
      name: talk.candidateName,
      ttl: 120, // seconds to join; the talk itself is ended by the booth's limit
      grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false },
    });
    return json({ token, endsAt: talk.endsAt });
    // purpleume:excerpt end
  });
}
