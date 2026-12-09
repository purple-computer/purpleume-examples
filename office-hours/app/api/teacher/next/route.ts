import { endConversation } from '@/lib/conversation';
import { handle, json } from '@/lib/http';
import { visitorOf } from '@/lib/people';
import { store } from '@/lib/store';

// POST /api/teacher/next: ends the current conversation and calls the first
// student in line into a new room.
export async function POST(request: Request) {
  return handle(async () => {
    if (visitorOf(request)?.role !== 'teacher') return json({ error: 'teachers only' }, 403);
    await endConversation();
    const called = await store().callNext(`oh-${crypto.randomUUID()}`, Date.now());
    return json({ called: called && { name: called.name, room: called.room } });
  });
}
