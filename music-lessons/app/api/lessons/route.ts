import { handle, json } from '@/lib/http';
import { newLessonId, studentKey } from '@/lib/lessons';
import { isTeacher } from '@/lib/session';

// POST /api/lessons: the teacher opens a lesson. The answer is the page of the
// lesson and the student's link, whose key is after # (never sent to a server).
export async function POST(request: Request) {
  return handle(async () => {
    if (!isTeacher(request)) return json({ error: 'sign in first' }, 401);
    const id = newLessonId();
    return json({ id, teacherPage: `/lesson/${id}`, studentLink: `/lesson/${id}#k=${studentKey(id)}` });
  });
}
