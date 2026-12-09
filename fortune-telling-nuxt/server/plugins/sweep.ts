// On a server that keeps running (`npm start`, `npm run dev`, the container
// on Render), sweep readings every 30 seconds, so that they end and are
// charged even when nobody has a page open. On Vercel the cron route and the
// pages' requests do it instead (see the README).
export default defineNitroPlugin((nitroApp) => {
  if (process.env.VERCEL) return;
  const timer = setInterval(() => {
    runSweep().catch((err: unknown) => console.error('sweep:', err instanceof Error ? err.message : err));
  }, 30_000);
  timer.unref();
  nitroApp.hooks.hook('close', () => clearInterval(timer));
});
