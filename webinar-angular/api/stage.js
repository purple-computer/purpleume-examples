// GET  /api/stage: the questions on stage, for a page that joins late.
// POST /api/stage {"key", "text", "asker"}: a presenter approves a question.
// The server keeps it and sends it to everyone in the room on the topic
// "stage". Messages from the server carry no `from`, which is how pages tell
// them from a message an attendee could have sent.
import { MAX_QUESTION, cleanText, handle, json, notFound, putOnStage, rest, roomName, sessionOf, stage } from './_lib.js';
import { kv } from './_kv.js';

export async function GET(request) {
  return handle(async () => {
    if (!sessionOf(request)) return json({ error: 'join first' }, 401);
    return json({ questions: await stage(kv()) });
  });
}

/** `<asker identity>:<question id>`: only attendees ask. */
export const KEY_RE = /^attendee-[\w-]{1,20}:[\w-]{1,40}$/;

export async function POST(request) {
  return handle(async () => {
    const session = sessionOf(request);
    if (!session) return json({ error: 'join first' }, 401);
    if (session.role !== 'presenter') return json({ error: 'only presenters approve questions' }, 403);

    const body = await request.json().catch(() => null);
    const key = typeof body?.key === 'string' && KEY_RE.test(body.key) ? body.key : null;
    const text = cleanText(body?.text, MAX_QUESTION);
    const asker = cleanText(body?.asker, 40);
    if (!key || !text) return json({ error: 'send {"key", "text", "asker"}' }, 400);

    const q = { key, text, asker, votes: 0, at: Date.now() };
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
