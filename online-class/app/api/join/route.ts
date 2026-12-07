import { cleanName } from '@/lib/names';
import { isClassCode, newStudentIdentity } from '@/lib/store';
import { body, handle, json, limited, startSession, store } from '@/lib/server';

// POST /api/join: a student joins a class with its code and their name. The
// server decides the identity (a random value) and looks up the room.
export async function POST(request: Request) {
  return handle(async () => {
    const slow = await limited(request, null, 'join', 20, 60);
    if (slow) return slow;

    const input = await body(request);
    const code = typeof input.code === 'string' ? input.code.trim().toUpperCase() : '';
    const name = cleanName(input.name);
    if (!name) return json({ error: 'enter your name' }, 400);
    if (!isClassCode(code) || !(await store().getClass(code))) return json({ error: 'no class with this code' }, 404);

    const identity = newStudentIdentity();
    await store().addStudent(code, identity);
    await startSession({ role: 'student', code, identity, name });
    return json({ code });
  });
}
