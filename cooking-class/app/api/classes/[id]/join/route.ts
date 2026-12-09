import { ID_RE, isStudentKey } from '@/lib/classes';
import { handle, json } from '@/lib/http';
import { cleanName, cookieHeader, STUDENT_COOKIE, studentValue } from '@/lib/session';

// POST /api/classes/<id>/join {"key", "name"}: a student enters their name on
// the class link. The server picks the identity and keeps it, with the class
// and the name, in a signed cookie that the token route reads.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const { id } = await params;
    if (!ID_RE.test(id)) return json({ error: 'no such class' }, 404);
    const body = await request.json().catch(() => null);
    if (!isStudentKey(id, body?.key)) return json({ error: 'open the class link exactly as you were sent it' }, 403);
    const name = cleanName(body?.name);
    if (!name) return json({ error: 'enter your name' }, 400);
    return json({ ok: true }, 200, { 'set-cookie': cookieHeader(STUDENT_COOKIE, studentValue(id, name)) });
  });
}
