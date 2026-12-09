import { body, handle, json, passcodeMatches } from '@/lib/http';
import type { Visitor } from '@/lib/people';
import { cookieHeader } from '@/lib/session';

// POST /api/teacher/sign-in { passcode }: stands in for your staff sign-in.
export async function POST(request: Request) {
  return handle(async () => {
    if (!passcodeMatches('TEACHER_PASSCODE', (await body(request)).passcode)) return json({ error: 'wrong passcode' }, 403);
    const teacher: Visitor = { role: 'teacher' };
    return new Response(null, { status: 204, headers: { 'set-cookie': cookieHeader(teacher) } });
  });
}
