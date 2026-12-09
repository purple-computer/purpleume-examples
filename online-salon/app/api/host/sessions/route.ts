import { body, handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';
import { isHost } from '@/lib/people';
import { addSession, listSessions } from '@/lib/salon';

// GET /api/host/sessions: every session, with speakers and bans.
export async function GET(request: Request) {
  return handle(async () => {
    if (!isHost(request)) return json({ error: 'hosts only' }, 401);
    return json({ sessions: await listSessions(kv()), now: Date.now() });
  });
}

// POST /api/host/sessions { title, start, minutes }: a session on the calendar.
export async function POST(request: Request) {
  return handle(async () => {
    if (!isHost(request)) return json({ error: 'hosts only' }, 401);
    const b = await body(request);
    const title = typeof b.title === 'string' ? b.title.replace(/[\p{Cc}\p{Cf}]/gu, '').trim().slice(0, 80) : '';
    const start = typeof b.start === 'string' ? Date.parse(b.start) : NaN;
    const minutes = Number(b.minutes);
    if (!title || !Number.isFinite(start)) return json({ error: 'enter a title and a start time' }, 400);
    if (!Number.isInteger(minutes) || minutes < 10 || minutes > 240) return json({ error: 'a session lasts 10 to 240 minutes' }, 400);
    return json(await addSession(kv(), title, start, minutes), 201);
  });
}
