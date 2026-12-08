import { adminOnly, json, store } from '@/lib/server';

// GET /api/feed: what the webhook received lately (new flags, and pauses of
// moderation), newest first. The incidents page asks every few seconds and
// offers to reload when there is something new.
export async function GET() {
  return adminOnly(async () => json({ items: await store().feed(), webhook: !!process.env.PURPLEUME_WEBHOOK_SECRET }));
}
