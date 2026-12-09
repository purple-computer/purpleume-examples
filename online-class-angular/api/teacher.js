// POST /api/teacher {"passcode": "..."}: the teacher signs in with the
// passcode and starts a class. The server makes the class code and the room
// name; the answer carries the code to give to students.
import { body, handle, json, limited, startSession, store, teacherPasscodeMatches, TEACHER_IDENTITY } from './_lib.js';
import { newClassCode, newRoomName } from './_store.js';

/** @param {Request} request */
export async function POST(request) {
  return handle(async () => {
    // Few tries per IP address, so the passcode cannot be guessed by trying.
    const slow = await limited(request, null, 'teacher', 10, 600);
    if (slow) return slow;

    const { passcode } = await body(request);
    if (!teacherPasscodeMatches(passcode)) return json({ error: 'wrong passcode' }, 401);

    for (let attempt = 0; attempt < 5; attempt++) {
      const code = newClassCode();
      if (!(await store().createClass(code, { room: newRoomName() }))) continue;
      const cookie = await startSession({ role: 'teacher', code, identity: TEACHER_IDENTITY });
      return json({ code }, 200, { 'set-cookie': cookie });
    }
    return json({ error: 'try again' }, 503);
  });
}
