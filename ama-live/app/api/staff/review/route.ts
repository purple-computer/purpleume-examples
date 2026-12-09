import { review } from '@/lib/ama';
import { body, handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';
import { isStaff } from '@/lib/staff';

// POST /api/staff/review {"id", "approve"}: approves or rejects a pending question.
export async function POST(request: Request) {
  return handle(async () => {
    if (!isStaff(request)) return json({ error: 'sign in first' }, 401);
    const b = await body(request);
    if (typeof b.id !== 'string' || typeof b.approve !== 'boolean') return json({ error: 'id and approve, please' }, 400);
    if (!(await review(kv(), b.id, b.approve))) return json({ error: 'that question is not pending' }, 404);
    return json({ ok: true });
  });
}
