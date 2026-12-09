// POST /api/leave: out of the queue and out of the current match, before
// looking for the next person or stopping.
import { answer, store, visitorId } from '#lib/server/random-chat.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = (event) =>
  answer(async () => {
    const id = visitorId(event, false);
    if (id) await store().leave(id);
    return null;
  });
