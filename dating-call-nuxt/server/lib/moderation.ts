import { ApiError, verifyWebhookRequest, WebhookSignatureError } from '@purpleume/server';
import type { PurpleumeClient, WebhookEvent } from '@purpleume/server';

import { peerOf } from './store';
import type { Store } from './store';

type Log = (line: string) => void;

/** How long the two cannot call each other after a report. Your app may unmatch them for good. */
export const BLOCK_SECONDS = 30 * 24 * 3600;

/**
 * The user reports the person they are (or just were) in a call with. The
 * other person comes from the stored call, not from the browser, so nobody
 * can report someone they did not talk to. Answers false for a call they were not in.
 */
export async function reportCall(store: Store, client: PurpleumeClient, callId: string, reporter: string, log: Log = console.log): Promise<boolean> {
  const call = await store.get(callId);
  const peer = call && peerOf(call, reporter);
  if (!call || !peer) return false;

  // The two cannot call each other any more. This comes first, so that it
  // holds even if the request below fails.
  await store.block(reporter, peer, BLOCK_SECONDS);
  try {
    // Out of the room now, and kept out of it until their token expires.
    await ignoreNotFound(client.participants.remove(call.id, peer, { ban: true }));
  } finally {
    // After the removal, so that their page hears "removed" from the room
    // before it hears "ended" from the server.
    await store.end(call.id, 'reported', reporter);
  }
  // A real service keeps reports in a database and reviews them. Here they
  // go to the log.
  log(JSON.stringify({ event: 'report', call: call.id, reporter, reported: peer }));
  return true;
}

/** What this example does with a verified webhook event. */
export async function onWebhookEvent(event: WebhookEvent, store: Store, client: PurpleumeClient, log: Log = console.log): Promise<void> {
  if (event.type === 'moderation.flagged') {
    const room = event.data.room.name;
    const identity = event.data.participant.identity;
    const call = room ? await store.get(room) : null;
    if (call && identity) {
      // This example's rule: flagged video ends the call. The flagged person
      // is removed and cannot come back into the room; then the room is
      // closed for the other person. Change it to suit your service.
      try {
        await ignoreNotFound(client.participants.remove(call.id, identity, { ban: true }));
        await ignoreNotFound(client.rooms.close(call.id));
      } finally {
        await store.end(call.id, 'moderation', null);
      }
      log(JSON.stringify({ event: event.type, call: call.id, identity, category: event.data.category, action: event.data.action }));
    }
  } else if (event.type === 'moderation.paused' || event.type === 'moderation.resumed') {
    // The account's moderation stopped (the Free plan's monthly limit, or a
    // sign-up under review) or runs again. Meanwhile video is not checked:
    // see "Before you go live" in the README.
    log(JSON.stringify({ event: event.type, call: event.data.room?.name ?? null, reason: event.data.reason }));
  }
  // Other event types (and types added later) are accepted and ignored.
}

/**
 * Verifies a delivery and acts on it once per event id. Answers the status
 * code for purpleUMe: 204 done, 400 not signed with this secret, 500 no
 * secret set.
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
  // A delivery can arrive more than once, with the same event id.
  if (!(await store.once(event.id, 24 * 3600))) return 204;
  try {
    await onWebhookEvent(event, store, client, log);
  } catch (err) {
    // Answering 500 makes purpleUMe deliver it again: let that one through.
    await store.forget(event.id);
    throw err;
  }
  return 204;
}

/** not_found: they had already left, or the room had already ended. */
async function ignoreNotFound(request: Promise<void>): Promise<void> {
  try {
    await request;
  } catch (err) {
    if (!(err instanceof ApiError && err.code === 'not_found')) throw err;
  }
}
