import { verifyWebhookRequest, WebhookSignatureError } from '@purpleume/server';
import type { WebhookEvent } from '@purpleume/server';

// POST /api/webhooks/purpleume: events from purpleUMe.
export async function POST(request: Request) {
  const secret = process.env.PURPLEUME_WEBHOOK_SECRET;
  if (!secret) {
    console.error('Set PURPLEUME_WEBHOOK_SECRET in .env.local (see .env.example).');
    return new Response(null, { status: 500 });
  }

  let event: WebhookEvent;
  try {
    // The signature covers the exact text, so do not use request.json().
    event = verifyWebhookRequest(await request.text(), request.headers, secret);
  } catch (err) {
    if (err instanceof WebhookSignatureError) return new Response(null, { status: 400 });
    throw err;
  }

  // A delivery can arrive twice. In your application, skip an event.id that
  // you have already handled.
  switch (event.type) {
    case 'participant.joined':
    case 'participant.left':
      console.log(event.type, event.data.participant.identity);
      break;
    case 'moderation.flagged':
      console.log(event.type, event.data.participant.identity, event.data.category, event.data.action);
      break;
    // The account's moderation stopped (quota: the Free plan's monthly limit;
    // review: the sign-up is under review) or runs again.
    case 'moderation.paused':
      console.log(event.type, event.data.reason, event.data.resumesAt ?? '');
      break;
    case 'moderation.resumed':
      console.log(event.type, event.data.reason);
      break;
    default: // new event types can appear
      console.log(event.type);
  }
  return new Response(null, { status: 204 });
}
