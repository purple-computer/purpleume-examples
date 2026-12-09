import { newClassId, studentKey } from '@/lib/classes';
import { handle, json } from '@/lib/http';
import { isInstructor } from '@/lib/session';

// POST /api/classes: the instructor opens a class. The answer is the page of
// the class and the students' link, whose key is after # (never sent to a
// server with the page request).
export async function POST(request: Request) {
  return handle(async () => {
    if (!isInstructor(request)) return json({ error: 'sign in first' }, 401);
    const id = newClassId();
    return json({ id, instructorPage: `/class/${id}`, studentLink: `/class/${id}#k=${studentKey(id)}` });
  });
}
