// POST /api/join {"code": "...", "name": "..."}: a student joins a class with
// its code and their name. The server decides the identity (a random value)
// and looks up the room.
import { body, cleanName, handle, json, limited, startSession, store } from './_lib.js';
import { isClassCode, newStudentIdentity } from './_store.js';

/** @param {Request} request */
export async function POST(request) {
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
    const cookie = await startSession({ role: 'student', code, identity, name });
    return json({ code, name }, 200, { 'set-cookie': cookie });
  });
}
