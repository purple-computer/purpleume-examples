import { handlePurpleumeWebhook } from '@/lib/purpleume-webhook';
import { handle, json, store } from '@/lib/server';

// POST /api/webhooks/purpleume: participant.joined and participant.left from
// purpleUMe, for the attendance on the coach's booking page. Add this address
// as a webhook endpoint in the dashboard (see the README).
export async function POST(request: Request) {
  return handle(async () => {
    const secret = process.env.PURPLEUME_WEBHOOK_SECRET;
    if (!secret) {
      console.error('Set PURPLEUME_WEBHOOK_SECRET to receive purpleUMe webhooks (see the README).');
      return new Response(null, { status: 500 });
    }
    // The signature covers the exact text, so do not use request.json().
    const result = await handlePurpleumeWebhook(await request.text(), request.headers, secret, store());
    return json({ received: result.status === 200 }, result.status);
  });
}
