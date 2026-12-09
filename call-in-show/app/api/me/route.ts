import { handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';
import { callerOf, lineup, newViewerCookie, viewerId } from '@/lib/show';

// GET /api/me: the viewer's own state. Gives a new viewer their id cookie.
export async function GET(request: Request) {
  return handle(async () => {
    let id = viewerId(request);
    const headers: Record<string, string> = {};
    if (!id) {
      const fresh = newViewerCookie();
      id = fresh.id;
      headers['set-cookie'] = fresh.header;
    }
    const caller = await callerOf(kv(), id);
    const { waiting } = await lineup(kv());
    const position = waiting.findIndex((c) => c.id === id) + 1;
    return json({ id, state: caller?.state ?? 'none', name: caller?.name ?? '', topic: caller?.topic ?? '', position}, 200, headers);
  });
}
