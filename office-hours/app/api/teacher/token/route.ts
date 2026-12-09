import { handle, json } from '@/lib/http';
import { TEACHER_IDENTITY, visitorOf } from '@/lib/people';
import { accessToken } from '@/lib/purpleume';
import { store } from '@/lib/store';

// POST /api/teacher/token: the teacher's token for the current conversation.
export async function POST(request: Request) {
  return handle(async () => {
    if (visitorOf(request)?.role !== 'teacher') return json({ error: 'teachers only' }, 403);
    const current = await store().current();
    if (!current?.room) return json({ error: 'nobody has been called' }, 409);
    const token = accessToken().mint({
      room: current.room,
      identity: TEACHER_IDENTITY,
      name: 'Teacher',
      ttl: 300,
      grants: { publish: true, subscribe: true, sources: ['camera', 'microphone', 'screen'], message: false },
    });
    return json({ token, room: current.room });
  });
}
