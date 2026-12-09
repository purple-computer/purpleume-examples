// GET /api/cron/close-rooms: closes the rooms of consultations that have
// ended. Vercel Cron calls it (vercel.json); any scheduler can. The routes
// also run the same check while people are on the pages (closeEndedRoomsSoon).
//
// With CRON_SECRET set, Vercel sends "Authorization: Bearer <CRON_SECRET>" and
// other callers are refused. Without it anyone may call it: it only closes
// rooms whose time is over.
import { closeEndedRooms } from '#lib/server/close-rooms.ts';
import { HttpAnswer, answer, cronSecret, limit, purpleume, store } from '#lib/server/consultation.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = (event) =>
  answer(async () => {
    const secret = cronSecret();
    if (secret && event.request.headers.get('authorization') !== `Bearer ${secret}`) throw new HttpAnswer(401, 'unauthorized');
    if (!secret) await limit(event, null, 'cron', 10, 60);
    const closed = await closeEndedRooms(store(), (room) => purpleume().rooms.close(room), Date.now());
    return { body: { closed } };
  });
