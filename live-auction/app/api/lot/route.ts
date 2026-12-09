import { handle, json } from '@/lib/http';
import { personOf } from '@/lib/people';
import { store } from '@/lib/store';

// GET /api/lot: the state now, for a page that opens, reconnects or missed a message.
export async function GET(request: Request) {
  return handle(async () => {
    if (!personOf(request)) return json({ error: 'register first' }, 401);
    return json(await store().state());
  });
}
