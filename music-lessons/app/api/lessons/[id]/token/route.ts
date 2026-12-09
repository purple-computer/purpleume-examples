import { handle, json } from '@/lib/http';
import { ID_RE, isPhoneCode, isStudentKey } from '@/lib/lessons';
import { lessonToken } from '@/lib/purpleume';
import { isTeacher } from '@/lib/session';

// POST /api/lessons/<id>/token {"role", "key"?, "code"?}: a token for the
// lesson's room. The teacher by the session cookie, the student with the key
// of their link, the phone with its code. Asked again on every reconnect.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const { id } = await params;
    if (!ID_RE.test(id)) return json({ error: 'no such lesson' }, 404);
    const body = await request.json().catch(() => null);
    switch (body?.role) {
      case 'teacher':
        if (!isTeacher(request)) return json({ error: 'sign in as the teacher' }, 401);
        return json({ token: lessonToken(id, 'teacher') });
      case 'student':
        if (!isStudentKey(id, body.key)) return json({ error: 'open the link you were sent' }, 403);
        return json({ token: lessonToken(id, 'student') });
      case 'hands':
        if (!isPhoneCode(id, body.code)) return json({ error: 'scan the code on the teacher\'s screen again' }, 403);
        return json({ token: lessonToken(id, 'hands') });
      default:
        return json({ error: 'role: teacher, student or hands' }, 400);
    }
  });
}
