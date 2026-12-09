import { handle, json } from '@/lib/http';
import { visitorOf } from '@/lib/people';
import { SLOT_MINUTES } from '@/lib/queue';
import { store } from '@/lib/store';

// GET /api/teacher: the line, the current student and who was helped.
export async function GET(request: Request) {
  return handle(async () => {
    if (visitorOf(request)?.role !== 'teacher') return json({ error: 'teachers only' }, 403);
    const [waiting, current, helped] = await Promise.all([store().waiting(), store().current(), store().helped()]);
    return json({
      waiting: waiting.map((e) => ({ name: e.name, question: e.question, joinedAt: e.joinedAt })),
      current: current && { name: current.name, question: current.question, room: current.room, calledAt: current.calledAt },
      helped,
      slotMinutes: SLOT_MINUTES,
      now: Date.now(),
    });
  });
}
