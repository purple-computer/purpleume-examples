// POST /api/join {"code", "name"}: a student joins a class with its code and
// their name. The server decides the identity (a random value) and looks up
// the room.
import { cleanName } from '../lib/names';
import { isClassCode, newStudentIdentity } from '../lib/store';

export default defineClassHandler(async (event) => {
  await limit(event, null, 'join', 20, 60);

  const input = await readJson(event);
  const code = typeof input.code === 'string' ? input.code.trim().toUpperCase() : '';
  const name = cleanName(input.name);
  if (!name) throw new HttpAnswer(400, 'enter your name');
  if (!isClassCode(code) || !(await useStore().getClass(code))) throw new HttpAnswer(404, 'no class with this code');

  const identity = newStudentIdentity();
  await useStore().addStudent(code, identity);
  await startSession(event, { role: 'student', code, identity, name });
  return { code, name };
});
