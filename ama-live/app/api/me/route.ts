import { newViewerCookie, viewerId } from '@/lib/ama';
import { handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';

// GET /api/me: the viewer's id and the questions they voted for. Gives a new viewer their id cookie.
export async function GET(request: Request) {
  return handle(async () => {
    let id = viewerId(request);
    const headers: Record<string, string> = {};
    if (!id) {
      const fresh = newViewerCookie();
      id = fresh.id;
      headers['set-cookie'] = fresh.header;
    }
    return json({ id, voted: await kv().list(`voted:${id}`) }, 200, headers);
  });
}
