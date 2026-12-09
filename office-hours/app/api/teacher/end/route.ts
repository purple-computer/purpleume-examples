import { endConversation } from '@/lib/conversation';
import { handle, json } from '@/lib/http';
import { visitorOf } from '@/lib/people';

// POST /api/teacher/end: ends the current conversation; the room closes.
export async function POST(request: Request) {
  return handle(async () => {
    if (visitorOf(request)?.role !== 'teacher') return json({ error: 'teachers only' }, 403);
    const ended = await endConversation();
    return json({ ended: ended?.name ?? null });
  });
}
