import { ID_RE, isCounterCode } from '@/lib/classes';
import { handle, json } from '@/lib/http';
import { classToken } from '@/lib/purpleume';
import { cookieOf, isInstructor, STUDENT_COOKIE, studentOf } from '@/lib/session';

// POST /api/classes/<id>/token {"role", "code"?}: a token for the class's
// room. The instructor by the session cookie, the counter device with the
// code of its link, a student by the cookie made when they entered their
// name. Asked again on every reconnect.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const { id } = await params;
    if (!ID_RE.test(id)) return json({ error: 'no such class' }, 404);
    const body = await request.json().catch(() => null);
    switch (body?.role) {
      case 'instructor':
        if (!isInstructor(request)) return json({ error: 'sign in as the instructor' }, 401);
        return json({ token: classToken(id, 'instructor') });
      case 'counter':
        if (!isCounterCode(id, body.code)) return json({ error: "scan the code on the instructor's screen again" }, 403);
        return json({ token: classToken(id, 'counter') });
      case 'student': {
        const student = studentOf(cookieOf(request, STUDENT_COOKIE));
        if (!student || student.classId !== id) return json({ error: 'enter your name on the class link first' }, 403);
        return json({ token: classToken(id, 'student', student) });
      }
      default:
        return json({ error: 'role: instructor, counter or student' }, 400);
    }
  });
}
