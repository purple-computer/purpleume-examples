import { handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';
import { callerOf, viewerId, viewerToken } from '@/lib/show';

// POST /api/token: the token for the viewer's page. The server decides from
// the store whether it can publish; the page asks again after every change.
export async function POST(request: Request) {
  return handle(async () => {
    const id = viewerId(request);
    if (!id) return json({ error: 'open the show page first' }, 401);
    return json(viewerToken(id, await callerOf(kv(), id)));
  });
}
