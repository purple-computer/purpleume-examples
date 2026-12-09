import { handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';
import { handleWebhook } from '@/lib/watched';
import { roomName } from '@/lib/wedding';

// POST /api/webhooks/purpleume: participant.joined, for the list of
// households who watched.
export async function POST(request: Request) {
  return handle(async () => {
    const secret = process.env.PURPLEUME_WEBHOOK_SECRET;
    if (!secret) {
      console.error('Set PURPLEUME_WEBHOOK_SECRET to receive webhooks (see the README).');
      return json({ error: 'webhooks are not set up' }, 500);
    }
    // The signature covers the exact text, so do not use request.json().
    const result = await handleWebhook(await request.text(), request.headers, secret, kv(), roomName());
    return json({ received: result.status === 200 }, result.status);
  });
}
