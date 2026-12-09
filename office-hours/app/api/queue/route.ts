import { body, cleanName, handle, json } from '@/lib/http';
import { cleanQuestion, visitorOf, type Visitor } from '@/lib/people';
import { cookieHeader } from '@/lib/session';
import { store } from '@/lib/store';

// POST /api/queue { name, question }: a student gets in line. The entry id,
// made by the server, goes into a signed cookie.
export async function POST(request: Request) {
  return handle(async () => {
    const visitor = visitorOf(request);
    if (visitor?.role === 'student' && (await store().get(visitor.entry))) return json({ error: 'you are already in line' }, 409);
    const input = await body(request);
    const name = cleanName(input.name);
    const question = cleanQuestion(input.question);
    if (!name || !question) return json({ error: 'enter your name and your question' }, 400);
    const id = crypto.randomUUID();
    await store().add({ id, name, question, joinedAt: Date.now(), status: 'waiting' });
    const student: Visitor = { role: 'student', entry: id };
    return json({ position: await store().position(id) }, 201, { 'set-cookie': cookieHeader(student) });
  });
}
