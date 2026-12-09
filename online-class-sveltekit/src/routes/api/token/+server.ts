// POST /api/token: a connection token for the visitor's class. The page asks
// for one to join, to join again after the teacher allowed or stopped them
// speaking, and the SDK asks for one (getToken) when it has to reconnect
// after the first token's 10 minutes are over.
import { accessToken, answer, currentSession, HttpAnswer, limit, sessionId, store } from '#lib/server/context.ts';
import { mintFor } from '#lib/server/tokens.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = (event) =>
  answer(async () => {
    const session = await currentSession(event.cookies);
    if (!session) throw new HttpAnswer(404, 'not in a class');
    await limit(event, sessionId(event.cookies), 'token', 30, 60);

    const info = await store().getClass(session.code);
    if (!info) throw new HttpAnswer(410, 'the class has ended');
    const allowed = session.role === 'student' && (await store().isAllowed(session.code, session.identity));
    return { token: mintFor(accessToken(), session, info.room, allowed) };
  });
