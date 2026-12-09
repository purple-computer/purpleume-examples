import { handle, json } from '@/lib/http';
import { handleWebhook } from '@/lib/webhook';

// POST /api/webhooks/purpleume: participant.left, to end the talk when the candidate leaves.
export async function POST(request: Request) {
  return handle(async () => {
    const secret = process.env.PURPLEUME_WEBHOOK_SECRET;
    if (!secret) {
      console.error('Set PURPLEUME_WEBHOOK_SECRET to receive webhooks (see the README).');
      return json({ error: 'webhooks are not set up' }, 500);
    }
    // The signature covers the exact text, so do not use request.json().
    const result = await handleWebhook(await request.text(), request.headers, secret);
    return json({ received: result.status === 200 }, result.status);
  });
}
