import { closeEndedRooms } from '@/lib/close-rooms';
import { handle, json, limited, purpleume, store } from '@/lib/server';

// GET /api/cron/close-rooms: closes the rooms of consultations that have
// ended. Vercel Cron calls it (vercel.json); any scheduler can. The pages also
// trigger the same check while people are on them (closeEndedRoomsSoon).
//
// With CRON_SECRET set, Vercel sends "Authorization: Bearer <CRON_SECRET>" and
// other callers are refused. Without it anyone may call it: it only closes
// rooms whose time is over.
export async function GET(request: Request) {
  return handle(async () => {
    const secret = process.env.CRON_SECRET;
    if (secret && request.headers.get('authorization') !== `Bearer ${secret}`) return json({ error: 'unauthorized' }, 401);
    if (!secret) {
      const slow = await limited(request, null, 'cron', 10, 60);
      if (slow) return slow;
    }
    const closed = await closeEndedRooms(store(), (room) => purpleume().rooms.close(room), Date.now());
    return json({ closed });
  });
}
