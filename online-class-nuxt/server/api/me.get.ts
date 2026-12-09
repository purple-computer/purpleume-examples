// GET /api/me: who the visitor is in which class, so that a reload goes back
// into the class. Also asked by a student page that may have missed a message
// from the server.
export default defineClassHandler(async (event) => {
  const session = await currentSession(event);
  // Not an error: most visitors are not in a class yet.
  if (!session) return { role: null };
  await limit(event, sessionId(event), 'me', 60, 60);
  const store = useStore();
  if (!(await store.getClass(session.code))) return { role: null, ended: true };

  return session.role === 'teacher'
    ? { role: 'teacher', code: session.code }
    : { role: 'student', code: session.code, name: session.name, allowed: await store.isAllowed(session.code, session.identity) };
});
