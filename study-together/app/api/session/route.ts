import { body, cleanName, handle, json } from '@/lib/http';
import { cleanGoal } from '@/lib/rooms';
import { clearCookieHeader, cookieHeader } from '@/lib/session';

export type Student = { identity: string; name: string; goal: string };

// POST /api/session { name, goal }: a name and a goal line, kept with an
// identity the server makes in a signed cookie. It stands in for your
// sign-in. DELETE signs out.
export async function POST(request: Request) {
  return handle(async () => {
    const input = await body(request);
    const name = cleanName(input.name);
    if (!name) return json({ error: 'enter your name' }, 400);
    const student: Student = { identity: `s-${crypto.randomUUID()}`, name, goal: cleanGoal(input.goal) };
    return new Response(null, { status: 204, headers: { 'set-cookie': cookieHeader(student) } });
  });
}

export async function DELETE() {
  return new Response(null, { status: 204, headers: { 'set-cookie': clearCookieHeader } });
}
