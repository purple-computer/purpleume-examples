import { handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';
import { isTeacher } from '@/lib/people';
import { rest } from '@/lib/purpleume';
import { tick } from '@/lib/tick';

// POST /api/teacher/tick: the teacher's page calls it every 15 seconds, so the
// warnings and the closing happen on time while it is open.
export async function POST(request: Request) {
  return handle(async () => {
    if (!isTeacher(request)) return json({ error: 'teachers only' }, 401);
    return json(await tick(kv(), rest(), Date.now()));
  });
}
