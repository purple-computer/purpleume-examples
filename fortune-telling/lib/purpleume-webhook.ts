// purpleUMe's webhook: who joined and left a reading's room, and when.
import { verifyWebhookRequest, WebhookSignatureError } from '@purpleume/server';
import type { HeadersLike, WebhookEvent } from '@purpleume/server';

import { presenceUpdate } from './billing';
import type { Store } from './store';
import { readingIdOf } from './store';

/** Event ids are remembered for a week, so that a repeated delivery is skipped. */
const EVENT_SECONDS = 7 * 24 * 3600;

export type WebhookResult = { status: number; note: string };

/**
 * Verifies a delivery on the exact text of the body and applies it.
 *
 * Deliveries can repeat and arrive in any order. A repeated event id is
 * skipped; and each event only sets fields of its own connection (`sid`)
 * that no other event sets, so applying the same event twice, or a `left`
 * before its `joined`, gives the same result.
 *
 * `options.now` is for the tests (the signature's age is checked against it).
 */
export async function handlePurpleumeWebhook(
  rawBody: string,
  headers: HeadersLike,
  secret: string,
  store: Store,
  options: { now?: Date } = {},
): Promise<WebhookResult> {
  // purpleume:excerpt start
  let event: WebhookEvent;
  try {
    event = verifyWebhookRequest(rawBody, headers, secret, options.now ? { now: options.now } : {});
  } catch (err) {
    if (err instanceof WebhookSignatureError) return { status: 400, note: `bad signature: ${err.reason}` };
    throw err;
  }

  const key = `purpleume:${event.id}`;
  if (await store.seen(key)) return { status: 200, note: 'duplicate' };

  let note = 'ignored';
  if (event.type === 'participant.joined' || event.type === 'participant.left') {
    const { room, participant } = event.data;
    const readingId = readingIdOf(room.name);
    // Only the two identities the server puts in a reading's tokens count.
    if (readingId && (participant.identity === 'reader' || participant.identity === 'client')) {
      const reading = await store.reading(readingId);
      if (reading && reading.room === room.name) {
        await store.addPresence(
          readingId,
          presenceUpdate({
            type: event.type,
            created: event.created,
            sid: participant.sid,
            identity: participant.identity,
            durationSeconds: event.type === 'participant.left' ? event.data.durationSeconds : undefined,
          }),
        );
        note = event.type === 'participant.joined' ? 'joined' : 'left';
      }
    }
  }
  // Other event types (and types added later) are accepted and ignored.

  // Remembered after it was applied: if applying failed, purpleUMe delivers
  // the event again and it is applied then.
  await store.remember(key, EVENT_SECONDS);
  console.log(JSON.stringify({ event: event.type, id: event.id, result: note }));
  return { status: 200, note };
  // purpleume:excerpt end
}
