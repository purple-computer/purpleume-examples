import { handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';
import { isTeacher, TEACHER_IDENTITY } from '@/lib/people';
import { accessToken } from '@/lib/purpleume';
import { listSlots, phaseOf, roomOf, ttlFor } from '@/lib/slots';

// POST /api/teacher/slots/<id>/token: the teacher's token for one slot's room.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    if (!isTeacher(request)) return json({ error: 'teachers only' }, 401);
    const { id } = await params;
    const slot = (await listSlots(kv())).find((s) => s.id === id);
    if (!slot) return json({ error: 'no such slot' }, 404);
    const now = Date.now();
    if (phaseOf(slot, now) === 'over') return json({ error: 'this slot is over' }, 410);
    const token = accessToken().mint({
      room: roomOf(slot),
      identity: TEACHER_IDENTITY,
      name: 'Teacher',
      ttl: ttlFor(slot, now),
      grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false },
    });
    return json({ token });
  });
}
