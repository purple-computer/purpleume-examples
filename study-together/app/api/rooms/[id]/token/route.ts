import { handle, json } from '@/lib/http';
import { accessToken } from '@/lib/purpleume';
import { roomOf } from '@/lib/rooms';
import { sessionOf } from '@/lib/session';

import type { Student } from '../../../session/route';

export const TTL = 600;

// POST /api/rooms/<id>/token: a camera-only token for a study room on the list.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const room = roomOf((await params).id);
    if (!room) return json({ error: 'no such study room' }, 404);
    const student = sessionOf<Student>(request);
    if (!student) return json({ error: 'enter your name first' }, 401);

    const token = accessToken().mint({
      room,
      identity: student.identity,
      name: student.name,
      // Shown under the tile by everyone's page; fixed for this connection.
      metadata: JSON.stringify({ goal: student.goal }),
      ttl: TTL,
      // The camera and nothing else: purpleUMe refuses a microphone or a
      // screen from this token, whatever the page does. Messages carry the
      // timer and the break chat.
      grants: { publish: true, subscribe: true, sources: ['camera'], message: true },
    });
    return json({ token });
  });
}
