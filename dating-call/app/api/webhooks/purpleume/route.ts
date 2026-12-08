import { ApiError, verifyWebhookRequest, WebhookSignatureError } from '@purpleume/server';
import type { WebhookEvent } from '@purpleume/server';

import { handle, purpleume, store } from '@/lib/server';

// POST /api/webhooks/purpleume: events from purpleUMe. Optional: without it
// flagged video is still blurred or hidden by purpleUMe, and people can still
// report each other.
export async function POST(request: Request) {
  return handle(async () => {
    const secret = process.env.PURPLEUME_WEBHOOK_SECRET;
    if (!secret) {
      console.error('Set PURPLEUME_WEBHOOK_SECRET to receive webhooks (see the README).');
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

    // A delivery can arrive more than once, with the same event id.
    if (!(await store().once(event.id, 24 * 3600))) return new Response(null, { status: 204 });
    try {
      await handleEvent(event);
    } catch (err) {
      // Answering 500 makes purpleUMe deliver it again: let that one through.
      await store().forget(event.id);
      throw err;
    }
    return new Response(null, { status: 204 });
  });
}

async function handleEvent(event: WebhookEvent): Promise<void> {
  if (event.type === 'moderation.flagged') {
    const room = event.data.room.name;
    const identity = event.data.participant.identity;
    const call = room ? await store().get(room) : null;
    if (call && identity) {
      // This example's rule: flagged video ends the call. The flagged person
      // is removed and cannot come back into the room; then the room is
      // closed for the other person. Change it to suit your service.
      try {
        await ignoreNotFound(purpleume().participants.remove(call.id, identity, { ban: true }));
        await ignoreNotFound(purpleume().rooms.close(call.id));
      } finally {
        await store().end(call.id, 'moderation', null);
      }
      console.log(JSON.stringify({ event: event.type, call: call.id, identity, category: event.data.category, action: event.data.action }));
    }
  } else if (event.type === 'moderation.paused' || event.type === 'moderation.resumed') {
    // The account's moderation stopped (the Free plan's monthly limit, or a
    // sign-up under review) or runs again. Meanwhile video is not checked:
    // see "Before you go live" in the README.
    console.log(JSON.stringify({ event: event.type, call: event.data.room?.name ?? null, reason: event.data.reason }));
  }
  // Other event types (and types added later) are accepted and ignored.
}

/** not_found: they had already left, or the room had already ended. */
async function ignoreNotFound(request: Promise<void>): Promise<void> {
  try {
    await request;
  } catch (err) {
    if (!(err instanceof ApiError && err.code === 'not_found')) throw err;
  }
}
