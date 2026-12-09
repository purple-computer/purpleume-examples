import { counterCode, ID_RE } from '@/lib/classes';
import { handle, json } from '@/lib/http';
import { isInstructor } from '@/lib/session';

// POST /api/classes/<id>/counter: the link for the counter device, shown as a
// QR code. It lets that device join as the counter view for three hours.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const { id } = await params;
    if (!isInstructor(request)) return json({ error: 'sign in first' }, 401);
    if (!ID_RE.test(id)) return json({ error: 'no such class' }, 404);
    return json({ counterLink: `/class/${id}/counter#c=${counterCode(id)}` });
  });
}
