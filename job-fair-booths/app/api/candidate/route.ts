import { clean, saveCandidate, type Visitor } from '@/lib/fair';
import { body, handle, json } from '@/lib/http';
import { cookieHeader } from '@/lib/session';

// POST /api/candidate { name, field }: stands in for the university sign-in.
// The candidate id, made by the server, goes into a signed cookie.
export async function POST(request: Request) {
  return handle(async () => {
    const input = await body(request);
    const name = clean(input.name, 40);
    const field = clean(input.field, 80);
    if (!name || !field) return json({ error: 'enter your name and your field of study' }, 400);
    const id = crypto.randomUUID();
    await saveCandidate({ id, name, field });
    const visitor: Visitor = { role: 'candidate', id };
    return json({ name }, 201, { 'set-cookie': cookieHeader(visitor) });
  });
}
