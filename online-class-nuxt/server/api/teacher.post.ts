// POST /api/teacher {"passcode"}: the teacher signs in with the passcode and
// starts a class. The server makes the class code and the room name; the
// answer carries the code to give to students.
import { newClassCode, newRoomName, TEACHER_IDENTITY } from '../lib/store';

export default defineClassHandler(async (event) => {
  // Few tries per IP address, so the passcode cannot be guessed by trying.
  await limit(event, null, 'teacher', 10, 600);

  const { passcode } = await readJson(event);
  if (!teacherPasscodeMatches(passcode)) throw new HttpAnswer(401, 'wrong passcode');

  for (let attempt = 0; attempt < 5; attempt++) {
    const code = newClassCode();
    if (!(await useStore().createClass(code, { room: newRoomName() }))) continue;
    await startSession(event, { role: 'teacher', code, identity: TEACHER_IDENTITY });
    return { code };
  }
  throw new HttpAnswer(503, 'try again');
});
