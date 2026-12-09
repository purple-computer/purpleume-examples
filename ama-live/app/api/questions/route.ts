import { randomUUID } from 'node:crypto';

import { allQuestions, board, PENDING_MAX, QUESTIONS_MAX, viewerId, type Question } from '@/lib/ama';
import { body, cleanText, handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';

// GET /api/questions: the approved questions by votes, and the one on screen.
export async function GET() {
  return handle(async () => json(await board(kv())));
}

// POST /api/questions {"name", "text"}: a new question, pending until the
// moderator approves it. Nothing goes to the room here.
export async function POST(request: Request) {
  return handle(async () => {
    const author = viewerId(request);
    if (!author) return json({ error: 'open the page first' }, 401);
    const b = await body(request);
    const text = cleanText(b.text, 200);
    const name = cleanText(b.name, 30) || 'Anonymous';
    if (text.length < 5) return json({ error: 'write a question of at least 5 characters' }, 400);
    const store = kv();
    const all = await allQuestions(store);
    if (all.length >= QUESTIONS_MAX) return json({ error: 'the session takes no more questions' }, 503);
    if (all.filter((q) => q.author === author && q.state === 'pending').length >= PENDING_MAX) {
      return json({ error: 'wait until the moderator has read your questions' }, 429);
    }
    const q: Question = { id: randomUUID().slice(0, 8), text, author, name, state: 'pending', askedAt: Date.now() };
    await store.set(`question:${q.id}`, q);
    await store.append('questions', q.id);
    return json({ id: q.id, state: q.state });
  });
}
