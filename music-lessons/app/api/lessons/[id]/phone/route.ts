import { handle, json } from '@/lib/http';
import { ID_RE, phoneCode } from '@/lib/lessons';
import { isTeacher } from '@/lib/session';

// POST /api/lessons/<id>/phone: the link for the teacher's phone, shown as a
// QR code. It lets the phone join as the hands camera for two hours.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const { id } = await params;
    if (!isTeacher(request)) return json({ error: 'sign in first' }, 401);
    if (!ID_RE.test(id)) return json({ error: 'no such lesson' }, 404);
    return json({ phoneLink: `/lesson/${id}/hands#c=${phoneCode(id)}` });
  });
}
