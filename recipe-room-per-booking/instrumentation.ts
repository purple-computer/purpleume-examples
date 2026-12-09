// Runs once when the server starts. On a server that keeps running (`npm
// start`, `npm run dev`, Render), close ended bookings' rooms every 30
// seconds. On Vercel the cron route and the pages' requests do it instead.
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== 'nodejs' || process.env.VERCEL) return;
  const { closeEnded } = await import('./lib/bookings');
  const { kv } = await import('./lib/kv');
  const { rest } = await import('./lib/purpleume');
  const timer = setInterval(() => {
    if (!process.env.PURPLEUME_API_SECRET) return;
    closeEnded(kv(), rest(), Date.now()).catch((err: unknown) => console.error('close:', err instanceof Error ? err.message : err));
  }, 30_000);
  timer.unref();
}
