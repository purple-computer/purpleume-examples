// POST /api/end: the teacher ends the class. Everyone is disconnected, and the
// class code stops working.
import { endClass } from '#lib/server/class-actions.ts';
import { answer, currentSession, endSession, HttpAnswer, purpleume, store } from '#lib/server/context.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = ({ cookies }) =>
  answer(async () => {
    const session = await currentSession(cookies);
    if (session?.role !== 'teacher') throw new HttpAnswer(403, 'teachers only');
    await endClass(store(), purpleume(), session.code);
    await endSession(cookies);
    return null;
  });
