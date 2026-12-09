import { handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';
import { notFound, rest } from '@/lib/purpleume';
import { MAX_QUESTION, type StageQuestion } from '@/lib/roles';
import { sessionOf } from '@/lib/session';
import { putOnStage, roomName, stage, type Session } from '@/lib/webinar';

// GET /api/stage: the questions on stage, for a page that joins late.
export async function GET(request: Request) {
  return handle(async () => {
    if (!sessionOf<Session>(request)) return json({ error: 'join first' }, 401);
    return json({ questions: await stage(kv()) });
  });
}

// POST /api/stage {"key", "text", "asker"}: a presenter approves a question.
// The server keeps it and sends it to everyone in the room on the topic
// "stage". Messages from the server carry no `from`, which is how pages tell
// them from a message an attendee could have sent.
export async function POST(request: Request) {
  return handle(async () => {
    const session = sessionOf<Session>(request);
    if (!session) return json({ error: 'join first' }, 401);
    if (session.role !== 'presenter') return json({ error: 'only presenters approve questions' }, 403);

    const body = (await request.json().catch(() => null)) as Partial<Record<'key' | 'text' | 'asker', unknown>> | null;
    const key = typeof body?.key === 'string' && /^attendee-[\w-]{1,20}:[\w-]{1,40}$/.test(body.key) ? body.key : null;
    const text = typeof body?.text === 'string' ? body.text.trim().slice(0, MAX_QUESTION) : '';
    const asker = typeof body?.asker === 'string' ? body.asker.trim().slice(0, 40) : '';
    if (!key || !text) return json({ error: 'send {"key", "text", "asker"}' }, 400);

    const q: StageQuestion = { key, text, asker, votes: 0, at: Date.now() };
    if (!(await putOnStage(kv(), q))) return json({ question: q, sent: false });
    try {
      await rest().rooms.sendMessage(roomName(), { topic: 'stage', payload: JSON.stringify(q) });
    } catch (err) {
      // not_found: the room is not open. The question is kept for GET.
      if (!notFound(err)) throw err;
    }
    return json({ question: q, sent: true });
  });
}
