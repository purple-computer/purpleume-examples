import { handle, json } from '@/lib/http';
import { cleanName, cookieHeader, LISTENER_COOKIE, listenerValue } from '@/lib/session';

// POST /api/listener {"name"}: a listener enters a name. The server picks the
// identity and keeps it in a signed cookie.
export async function POST(request: Request) {
  return handle(async () => {
    const body = await request.json().catch(() => null);
    const name = cleanName(body?.name);
    if (!name) return json({ error: 'enter a name' }, 400);
    return json({ ok: true }, 200, { 'set-cookie': cookieHeader(LISTENER_COOKIE, listenerValue(name)) });
  });
}
