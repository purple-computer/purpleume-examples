import { closeEnded } from '@/lib/bookings';
import { handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';
import { rest } from '@/lib/purpleume';

// GET /api/cron/close: closes the rooms of bookings that have ended. Vercel
// Cron calls it (vercel.json); any scheduler can, every minute.
//
// With CRON_SECRET set, Vercel sends "Authorization: Bearer <CRON_SECRET>" and
// other callers are refused. Set it in production, so outsiders cannot make
// your server call the API; it only closes rooms that are due anyway.
export async function GET(request: Request) {
  return handle(async () => {
    const secret = process.env.CRON_SECRET;
    if (secret && request.headers.get('authorization') !== `Bearer ${secret}`) return json({ error: 'unauthorized' }, 401);
    return json({ closed: await closeEnded(kv(), rest(), Date.now()) });
  });
}
