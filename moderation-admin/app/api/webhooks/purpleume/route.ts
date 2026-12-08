import { handle, json, store } from '@/lib/server';
import { handlePurpleumeWebhook } from '@/lib/webhook';

// POST /api/webhooks/purpleume: moderation.flagged, moderation.paused and
// moderation.resumed from purpleUMe. Optional: without it the console still
// lists incidents; it only does not hear of new ones by itself.
export async function POST(request: Request) {
  return handle(async () => {
    const secret = process.env.PURPLEUME_WEBHOOK_SECRET;
    if (!secret) {
      console.error('Set PURPLEUME_WEBHOOK_SECRET to receive webhooks (see the README).');
      return new Response(null, { status: 500 });
    }
    // The signature covers the exact text, so do not use request.json().
    const result = await handlePurpleumeWebhook(await request.text(), request.headers, secret, store());
    return json({ received: result.status === 200 }, result.status);
  });
}
