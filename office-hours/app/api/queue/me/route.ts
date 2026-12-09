import { handle, json } from '@/lib/http';
import { visitorOf } from '@/lib/people';
import { clearCookieHeader } from '@/lib/session';
import { store } from '@/lib/store';

// GET /api/queue/me: the student's place in line, or "called" when it is
// their turn. The page asks every few seconds. No token here: the student
// asks for it with POST /api/queue/me/token when they press Join.
export async function GET(request: Request) {
  return handle(async () => {
    const visitor = visitorOf(request);
    if (visitor?.role !== 'student') return json({ status: 'none' });
    const entry = await store().get(visitor.entry);
    if (!entry) return json({ status: 'done' });
    if (entry.status === 'called') return json({ status: 'called', name: entry.name });
    return json({ status: 'waiting', name: entry.name, question: entry.question, position: await store().position(entry.id) });
  });
}

// DELETE /api/queue/me: leave the line (or forget a finished conversation).
export async function DELETE(request: Request) {
  return handle(async () => {
    const visitor = visitorOf(request);
    if (visitor?.role === 'student') await store().remove(visitor.entry);
    return new Response(null, { status: 204, headers: { 'set-cookie': clearCookieHeader } });
  });
}
