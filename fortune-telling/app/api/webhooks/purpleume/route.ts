import { handle, json, store, sweepSoon } from '@/lib/server';
import { handlePurpleumeWebhook } from '@/lib/purpleume-webhook';

// POST /api/webhooks/purpleume: participant.joined and participant.left from
// purpleUMe. The minutes of a reading are counted from these.
export async function POST(request: Request) {
  return handle(async () => {
    const secret = process.env.PURPLEUME_WEBHOOK_SECRET;
    if (!secret) {
      console.error('Set PURPLEUME_WEBHOOK_SECRET to receive webhooks (see the README).');
      return new Response(null, { status: 500 });
    }
    // The signature covers the exact text, so do not use request.json().
    const result = await handlePurpleumeWebhook(await request.text(), request.headers, secret, store());
    sweepSoon();
    return json({ received: result.status === 200 }, result.status);
  });
}
