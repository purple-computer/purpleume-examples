import { verifyWebhookRequest, WebhookSignatureError } from '@purpleume/server';
import type { WebhookEvent } from '@purpleume/server';

import { handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';
import { recordRemoval } from '@/lib/reports';

// POST /api/webhooks/purpleume: participant.left with the reason kicked or
// banned, recorded next to the decision on the person's case.
export async function POST(request: Request) {
  return handle(async () => {
    const secret = process.env.PURPLEUME_WEBHOOK_SECRET;
    if (!secret) {
      console.error('Set PURPLEUME_WEBHOOK_SECRET to receive webhooks (see the README).');
      return json({ error: 'webhooks are not set up' }, 500);
    }
    let event: WebhookEvent;
    try {
      // The signature covers the exact text, so do not use request.json().
      event = verifyWebhookRequest(await request.text(), request.headers, secret);
    } catch (err) {
      if (err instanceof WebhookSignatureError) return json({ error: 'bad signature' }, 400);
      throw err;
    }
    // Deliveries can repeat: the event id is remembered for a week.
    if (!(await kv().add(`event:${event.id}`, 1, 7 * 24 * 3600))) return json({ received: true });
    if (event.type === 'participant.left' && (event.data.reason === 'kicked' || event.data.reason === 'banned')) {
      await recordRemoval(kv(), event.data.participant.identity, event.data.room.name, event.data.reason, event.created);
    }
    // Other event types, and types added later, are accepted and ignored.
    return json({ received: true });
  });
}
