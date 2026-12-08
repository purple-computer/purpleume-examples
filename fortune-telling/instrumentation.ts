// Runs once when the server starts. On a server that keeps running (`npm
// start`, `npm run dev`, Render), sweep readings every 30 seconds, so that
// they end and are charged even when nobody has a page open. On Vercel the
// cron job and the pages' requests do it instead (see the README).
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== 'nodejs' || process.env.VERCEL) return;
  const { runSweep } = await import('./lib/server');
  const timer = setInterval(() => {
    runSweep().catch((err: unknown) => console.error('sweep:', err instanceof Error ? err.message : err));
  }, 30_000);
  timer.unref();
}
