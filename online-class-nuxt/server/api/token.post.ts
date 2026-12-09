// POST /api/token: a connection token for the visitor's class. The page asks
// for one to join, to join again after the teacher allowed or stopped them
// speaking, and the SDK asks for one (getToken) when it has to reconnect
// after the first token's 10 minutes are over.
import { mintFor } from '../lib/tokens';

export default defineClassHandler(async (event) => {
  const session = await currentSession(event);
  if (!session) throw new HttpAnswer(404, 'not in a class');
  await limit(event, sessionId(event), 'token', 30, 60);

  const store = useStore();
  const info = await store.getClass(session.code);
  if (!info) throw new HttpAnswer(410, 'the class has ended');
  const allowed = session.role === 'student' && (await store.isAllowed(session.code, session.identity));
  return { token: mintFor(useAccessToken(), session, info.room, allowed) };
});
