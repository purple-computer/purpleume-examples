import { newClassCode, newRoomName, TEACHER_IDENTITY } from '@/lib/store';
import { body, handle, json, limited, startSession, store, teacherPasscodeMatches } from '@/lib/server';

// POST /api/teacher: the teacher signs in with the passcode and starts a class.
// The server makes the class code and the room name; the answer carries the
// code to give to students.
export async function POST(request: Request) {
  return handle(async () => {
    // Few tries per IP address, so the passcode cannot be guessed by trying.
    const slow = await limited(request, null, 'teacher', 10, 600);
    if (slow) return slow;

    const { passcode } = await body(request);
    if (!teacherPasscodeMatches(passcode)) return json({ error: 'wrong passcode' }, 401);

    for (let attempt = 0; attempt < 5; attempt++) {
      const code = newClassCode();
      if (!(await store().createClass(code, { room: newRoomName() }))) continue;
      await startSession({ role: 'teacher', code, identity: TEACHER_IDENTITY });
      return json({ code });
    }
    return json({ error: 'try again' }, 503);
  });
}
