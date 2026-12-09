// POST /api/match: pairs the visitor with someone, or keeps them waiting. The
// page calls it about once a second while it waits. When a match is made, the
// answer carries a token for the new room; the browser never picks the room.
import { answer, clientIp, HttpAnswer, limit, mint, store, visitorId } from '#lib/server/random-chat.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = (event) =>
  answer(async () => {
    const id = visitorId(event, true)!;
    await limit(event, id, 'match', 90, 60);

    const result = await store().match(id, clientIp(event));
    if (result.status === 'banned') throw new HttpAnswer(403, 'banned', { status: 'banned' });
    if (result.status === 'waiting') return { status: 'waiting' };
    return { status: 'matched', token: mint(result.room, id) };
  });
