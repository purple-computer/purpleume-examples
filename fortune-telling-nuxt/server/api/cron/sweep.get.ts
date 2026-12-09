// GET /api/cron/sweep: ends readings whose minutes are used up or whose room
// stayed empty, and charges ended ones. Vercel Cron calls it (vercel.json);
// any scheduler can. The pages also trigger the same sweep while people are
// on them (sweepSoon), and on a server that keeps running
// server/plugins/sweep.ts does it every 30 seconds.
//
// With CRON_SECRET set, Vercel sends "Authorization: Bearer <CRON_SECRET>" and
// other callers are refused. Without it anyone may call it: it only does what
// the rules would do on the next page request anyway.
export default defineFortuneHandler(async (event) => {
  const secret = setting('cronSecret', 'CRON_SECRET');
  if (secret && getRequestHeader(event, 'authorization') !== `Bearer ${secret}`) return answer(event, { status: 401, body: { error: 'unauthorized' } });
  if (!secret) {
    const slow = await limited(event, null, 'cron', 10, 60);
    if (slow) return answer(event, slow);
  }
  return { done: await runSweep() };
});
