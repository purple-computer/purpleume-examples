// GET /api/me: whether the student may speak now. Asked by a student page
// that may have missed a message from the server while it reconnected.
import { answer, currentSession, limit, sessionId, store } from '#lib/server/context.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = (event) =>
  answer(async () => {
    const session = await currentSession(event.cookies);
    // Not an error: most visitors are not in a class.
    if (!session) return { role: null };
    await limit(event, sessionId(event.cookies), 'me', 60, 60);
    if (!(await store().getClass(session.code))) return { role: null, ended: true };

    return session.role === 'teacher'
      ? { role: 'teacher', code: session.code }
      : { role: 'student', code: session.code, name: session.name, allowed: await store().isAllowed(session.code, session.identity) };
  });
