import { handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';
import { rest } from '@/lib/purpleume';
import { tick } from '@/lib/tick';

// GET /api/cron/tick: the same as the teacher's page does, for a scheduler
// that calls it every minute, so rooms close on time with the page closed.
// It answers only with "Authorization: Bearer <CRON_SECRET>".
export async function GET(request: Request) {
  return handle(async () => {
    const secret = process.env.CRON_SECRET;
    if (!secret) return json({ error: 'set CRON_SECRET to use this route' }, 404);
    if (request.headers.get('authorization') !== `Bearer ${secret}`) return json({ error: 'unauthorized' }, 401);
    return json(await tick(kv(), rest(), Date.now()));
  });
}
