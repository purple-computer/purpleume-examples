import { handle, json, limited, runSweep } from '@/lib/server';

// GET /api/cron/sweep: ends readings whose minutes are used up or whose room
// stayed empty, and charges ended ones. Vercel Cron calls it (vercel.json);
// any scheduler can. The pages also trigger the same sweep while people are
// on them (sweepSoon).
//
// With CRON_SECRET set, Vercel sends "Authorization: Bearer <CRON_SECRET>" and
// other callers are refused. Without it anyone may call it: it only does what
// the rules would do on the next page request anyway.
export async function GET(request: Request) {
  return handle(async () => {
    const secret = process.env.CRON_SECRET;
    if (secret && request.headers.get('authorization') !== `Bearer ${secret}`) return json({ error: 'unauthorized' }, 401);
    if (!secret) {
      const slow = await limited(request, null, 'cron', 10, 60);
      if (slow) return slow;
    }
    return json({ done: await runSweep() });
  });
}
