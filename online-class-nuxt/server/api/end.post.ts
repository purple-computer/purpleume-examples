// POST /api/end: the teacher ends the class. Everyone is disconnected, and the
// class code stops working.
import { endClass } from '../lib/class-actions';

export default defineClassHandler(async (event) => {
  const session = await currentSession(event);
  if (session?.role !== 'teacher') throw new HttpAnswer(403, 'teachers only');
  await endClass(useStore(), usePurpleume(), session.code);
  await endSession(event);
  setResponseStatus(event, 204);
  return null;
});
