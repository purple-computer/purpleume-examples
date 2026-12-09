// GET /api/slots: the slots a client can book.
import { answer, closeEndedRoomsSoon, currency, limit, store } from '#lib/server/consultation.ts';
import { publicSlots } from '#lib/server/views.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = (event) =>
  answer(async () => {
    await limit(event, null, 'slots', 60, 60);
    await closeEndedRoomsSoon();
    const now = Date.now();
    return { body: { slots: publicSlots(await store().slots(now), currency(), now) } };
  });
