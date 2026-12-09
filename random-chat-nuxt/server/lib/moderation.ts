import { ApiError, verifyWebhookRequest, WebhookSignatureError } from '@purpleume/server';
import type { PurpleumeClient, WebhookEvent } from '@purpleume/server';

import { BAN_SECONDS } from './rules';
import type { Store } from './store';

type Log = (line: string) => void;

// purpleume:excerpt start
/**
 * Takes someone out of the call and out of matching for a day: after a
 * report, or when moderation flags their video. The ban in the store comes
 * first, so that they stay out even if the request to purpleUMe fails.
 */
export async function removeAndBan(store: Store, client: PurpleumeClient, room: string, identity: string, ip: string): Promise<void> {
  await store.ban(identity, ip, BAN_SECONDS);
  try {
    // Out of the room now, and kept out of it until their token expires.
    await client.participants.remove(room, identity, { ban: true });
  } catch (err) {
    // not_found: they had already left.
    if (!(err instanceof ApiError && err.code === 'not_found')) throw err;
  }
}

/**
 * What this example does with a verified webhook event. A delivery can arrive
 * twice; removing and banning twice does no harm, so event.id is not tracked.
 */
export async function onWebhookEvent(event: WebhookEvent, store: Store, client: PurpleumeClient, log: Log = console.log): Promise<void> {
  if (event.type === 'moderation.flagged') {
    const room = event.data.room.name;
    const identity = event.data.participant.identity;
    if (!room || !identity) return;
    // This example's rule: whoever is flagged leaves the call and is kept
    // out of matching for a day. Change it to suit your service.
    const call = await store.call(identity);
    await removeAndBan(store, client, room, identity, call?.ip ?? '');
    log(JSON.stringify({ event: event.type, room, identity, category: event.data.category, action: event.data.action }));
  } else if (event.type === 'moderation.paused' || event.type === 'moderation.resumed') {
    // The account's moderation stopped (the Free plan's monthly limit, or a
    // sign-up under review) or runs again. Meanwhile video is not checked:
    // see "Before you go live" in the README.
    log(JSON.stringify({ event: event.type, room: event.data.room?.name ?? null, reason: event.data.reason }));
  }
  // Other event types (and types added later) are accepted and ignored.
}
// purpleume:excerpt end

/**
 * Verifies a delivery and acts on it. Answers the status code for purpleUMe:
 * 204 done, 400 not signed with this secret, 500 no secret set.
 */
export async function receiveWebhook(
  rawBody: string | Uint8Array,
  headers: Record<string, string | undefined>,
  secret: string,
  store: Store,
  client: PurpleumeClient,
  log: Log = console.log,
): Promise<204 | 400 | 500> {
  if (!secret) {
    console.error('Set PURPLEUME_WEBHOOK_SECRET to receive webhooks (see the README).');
    return 500;
  }
  let event: WebhookEvent;
  try {
    // The signature covers the exact bytes, so verify the raw body.
    event = verifyWebhookRequest(rawBody, headers, secret);
  } catch (err) {
    if (err instanceof WebhookSignatureError) return 400;
    throw err;
  }
  await onWebhookEvent(event, store, client, log);
  return 204;
}
