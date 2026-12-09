// POST /api/token: a new token for the room of the visitor's current match.
// The SDK asks for it (getToken) when it has to reconnect after the first
// token's 10 minutes are over.
import { answer, HttpAnswer, limit, mint, store, visitorId } from '#lib/server/random-chat.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = (event) =>
  answer(async () => {
    const id = visitorId(event, false);
    if (!id) throw new HttpAnswer(404, 'no match');
    await limit(event, id, 'token', 30, 60);

    const call = await store().call(id);
    if (!call) throw new HttpAnswer(404, 'no match');
    return { token: mint(call.room, id) };
  });
