// GET /api/me: who the visitor is in which class, so that a reload goes back
// into the class. Also asked by a student page that may have missed a message
// from the server.
import { currentSession, handle, json, limited, sessionId, store } from './_lib.js';

/** @param {Request} request */
export async function GET(request) {
  return handle(async () => {
    const session = await currentSession(request);
    // Not an error: most visitors are not in a class yet.
    if (!session) return json({ role: null });
    const slow = await limited(request, sessionId(request), 'me', 60, 60);
    if (slow) return slow;
    if (!(await store().getClass(session.code))) return json({ role: null, ended: true });

    return session.role === 'teacher'
      ? json({ role: 'teacher', code: session.code })
      : json({ role: 'student', code: session.code, name: session.name, allowed: await store().isAllowed(session.code, session.identity) });
  });
}
