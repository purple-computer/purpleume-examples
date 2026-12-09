import { handle, json } from '@/lib/http';
import { cookieOf, HOST_COOKIE, isHostValue } from '@/lib/session';
import { cleanTopic, newTalkId } from '@/lib/talks';

// POST /api/talks {"topic"}: the host starts a talk. Nothing is stored: the
// room begins when the host joins it.
export async function POST(request: Request) {
  return handle(async () => {
    if (!isHostValue(cookieOf(request, HOST_COOKIE))) return json({ error: 'sign in as the host' }, 401);
    const body = await request.json().catch(() => null);
    const topic = cleanTopic(body?.topic);
    if (!topic) return json({ error: 'enter a topic' }, 400);
    const id = newTalkId();
    return json({ id, page: `/talk/${id}?topic=${encodeURIComponent(topic)}` });
  });
}
