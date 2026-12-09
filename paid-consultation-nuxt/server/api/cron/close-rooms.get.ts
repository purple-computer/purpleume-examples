// GET /api/cron/close-rooms: closes the rooms of consultations that have
// ended. Vercel Cron calls it (vercel.json); any scheduler can. The pages also
// trigger the same check while people are on them (closeEndedRoomsSoon).
//
// With CRON_SECRET set, Vercel sends "Authorization: Bearer <CRON_SECRET>" and
// other callers are refused. Without it anyone may call it: it only closes
// rooms whose time is over.
import { closeEndedRooms } from '../../lib/close-rooms';

export default defineConsultationHandler(async (event) => {
  const secret = cronSecret();
  if (secret && getHeader(event, 'authorization') !== `Bearer ${secret}`) throw new HttpAnswer(401, 'unauthorized');
  if (!secret) await limit(event, null, 'cron', 10, 60);
  const closed = await closeEndedRooms(useStore(), (room) => usePurpleume().rooms.close(room), Date.now());
  return { closed };
});
