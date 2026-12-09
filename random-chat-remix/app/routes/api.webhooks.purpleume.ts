// POST /api/webhooks/purpleume: events from purpleUMe. Optional: without it
// flagged video is still blurred or blocked by purpleUMe, and people can still
// report each other.
import { ApiError, verifyWebhookRequest, WebhookSignatureError } from '@purpleume/server';
import type { WebhookEvent } from '@purpleume/server';

import { handle, purpleume, store } from '../lib/chat.server';
import { BAN_SECONDS } from '../lib/rules';
import type { Route } from './+types/api.webhooks.purpleume';

export async function action({ request }: Route.ActionArgs) {
  return handle(request, async () => {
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

    // A delivery can arrive twice. Removing and banning twice does no harm,
    // so this handler does not keep track of event.id.
    if (event.type === 'moderation.flagged') {
      const room = event.data.room.name;
      const identity = event.data.participant.identity;
      if (room && identity) {
        // This example's rule: whoever is flagged leaves the call and is kept
        // out of matching for a day. Change it to suit your service.
        const call = await store().call(identity);
        await store().ban(identity, call?.ip ?? '', BAN_SECONDS);
        try {
          await purpleume().participants.remove(room, identity, { ban: true });
        } catch (err) {
          if (!(err instanceof ApiError && err.code === 'not_found')) throw err;
        }
        console.log(JSON.stringify({ event: event.type, room, identity, category: event.data.category, action: event.data.action }));
      }
    } else if (event.type === 'moderation.paused' || event.type === 'moderation.resumed') {
      // The account's moderation stopped (the Free plan's monthly limit, or a
      // sign-up under review) or runs again. Meanwhile video is not checked:
      // see "Before you go live" in the README.
      console.log(JSON.stringify({ event: event.type, room: event.data.room?.name ?? null, reason: event.data.reason }));
    }
    // Other event types (and types added later) are accepted and ignored.
    return new Response(null, { status: 204 });
  });
}
