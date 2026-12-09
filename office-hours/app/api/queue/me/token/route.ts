import { handle, json } from '@/lib/http';
import { studentIdentity, visitorOf } from '@/lib/people';
import { accessToken } from '@/lib/purpleume';
import { store } from '@/lib/store';

export const TTL = 300;

// POST /api/queue/me/token: a token for the student's one-to-one room, only
// once the teacher has called them.
export async function POST(request: Request) {
  return handle(async () => {
    // purpleume:excerpt start
    const visitor = visitorOf(request);
    if (visitor?.role !== 'student') return json({ error: 'get in line first' }, 401);
    const entry = await store().get(visitor.entry);
    if (!entry) return json({ error: 'your conversation has ended' }, 410);
    // The waiting room is this check: until the teacher calls them, a student
    // has no room name and gets no token.
    if (entry.status !== 'called' || !entry.room) return json({ error: 'it is not your turn yet' }, 409);

    const token = accessToken().mint({
      room: entry.room, // one room per conversation, made when the teacher called
      identity: studentIdentity(entry.id),
      name: entry.name,
      ttl: TTL,
      // Screen too: to show the code or the assignment they are stuck on.
      grants: { publish: true, subscribe: true, sources: ['camera', 'microphone', 'screen'], message: false },
    });
    return json({ token });
    // purpleume:excerpt end
  });
}
