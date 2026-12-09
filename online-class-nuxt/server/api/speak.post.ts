// POST /api/speak {"identity", "allowed"}: the teacher lets a student speak,
// or stops them. See server/lib/class-actions.ts.
import { setSpeaking } from '../lib/class-actions';

export default defineClassHandler(async (event) => {
  const session = await currentSession(event);
  if (session?.role !== 'teacher') throw new HttpAnswer(403, 'teachers only');
  await limit(event, sessionId(event), 'speak', 60, 60);

  const input = await readJson(event);
  const allowed = input.allowed === true;
  const result = await setSpeaking(useStore(), usePurpleume(), session.code, input.identity, allowed);
  if (result.status !== 200) throw new HttpAnswer(result.status, result.status === 404 ? 'no such student in this class' : 'the class has ended');
  return { allowed, delivered: result.delivered };
});
