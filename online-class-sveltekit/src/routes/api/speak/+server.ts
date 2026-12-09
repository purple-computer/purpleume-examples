// POST /api/speak {"identity", "allowed"}: the teacher lets a student speak,
// or stops them. See src/lib/server/class-actions.ts.
import { setSpeaking } from '#lib/server/class-actions.ts';
import { answer, currentSession, HttpAnswer, limit, purpleume, readJson, sessionId, store } from '#lib/server/context.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = (event) =>
  answer(async () => {
    const session = await currentSession(event.cookies);
    if (session?.role !== 'teacher') throw new HttpAnswer(403, 'teachers only');
    await limit(event, sessionId(event.cookies), 'speak', 60, 60);

    const input = await readJson(event.request);
    const allowed = input.allowed === true;
    const result = await setSpeaking(store(), purpleume(), session.code, input.identity, allowed);
    if (result.status !== 200) throw new HttpAnswer(result.status, result.status === 404 ? 'no such student in this class' : 'the class has ended');
    return { allowed, delivered: result.delivered };
  });
