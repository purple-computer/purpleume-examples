import { allQuestions } from '@/lib/ama';
import { handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';
import { isStaff } from '@/lib/staff';

// GET /api/staff/questions: every question with its state and votes, and the one on screen.
export async function GET(request: Request) {
  return handle(async () => {
    if (!isStaff(request)) return json({ error: 'sign in first' }, 401);
    const questions = (await allQuestions(kv())).map(({ author: _author, ...q }) => q);
    return json({ questions, current: (await kv().get<string>('current')) || null });
  });
}
