import { putOnScreen } from '@/lib/ama';
import { body, handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';
import { isStaff } from '@/lib/staff';

// POST /api/staff/show {"id"}: puts a question on every screen; {"id": null} clears it.
export async function POST(request: Request) {
  return handle(async () => {
    if (!isStaff(request)) return json({ error: 'sign in first' }, 401);
    const id = (await body(request)).id;
    if (id !== null && typeof id !== 'string') return json({ error: 'id, please' }, 400);
    const card = await putOnScreen(kv(), id);
    if (card === false) return json({ error: 'approve the question first' }, 404);
    return json({ current: card });
  });
}
