// The two ways an event comes in, the webhook and the catch-up, end in the
// same step: one atomic KV commit that records the id and queues the event.
import type { PurpleumeClient, WebhookEvent } from '@purpleume/server';

/** Event ids are kept as long as purpleUMe keeps events: 30 days. */
const ID_KEPT_MS = 30 * 24 * 3600 * 1000;
// Deliveries are retried for about a day and are not ordered, so the catch-up
// reads from a day before the newest event it has seen.
const CATCH_UP_MARGIN_SECONDS = 24 * 3600;

/**
 * Records the id and queues the event in one commit. False for an id seen
 * before: the check fails when the key already has a versionstamp, and then
 * nothing is written and nothing is queued.
 */
export async function recordAndQueue(kv: Deno.Kv, event: WebhookEvent, source: 'webhook' | 'catch-up'): Promise<boolean> {
  const key = ['events', event.id];
  const result = await kv.atomic()
    .check({ key, versionstamp: null })
    .set(key, { type: event.type, created: event.created, source }, { expireIn: ID_KEPT_MS })
    .max(['newest'], BigInt(event.created)) // where the next catch-up starts
    .enqueue(event, { backoffSchedule: [1000, 5000, 30_000, 120_000, 600_000] })
    .commit();
  return result.ok;
}

/** Reads GET /v1/events from a day before the newest event seen, and queues the new ones. */
export async function catchUp(kv: Deno.Kv, client: PurpleumeClient, now = Date.now()): Promise<{ listed: number; queued: number }> {
  // A 64-bit counter in KV: a bigint, or a Deno.KvU64 on older Deno versions.
  const stored = (await kv.get<bigint | Deno.KvU64>(['newest'])).value;
  const newest = stored === null ? null : Number(typeof stored === 'bigint' ? stored : stored.value);
  const nowSeconds = Math.floor(now / 1000);
  const since = new Date(((newest ?? nowSeconds) - CATCH_UP_MARGIN_SECONDS) * 1000);
  let listed = 0;
  let queued = 0;
  for await (const event of client.events.listAll({ since, limit: 200 }, { timeoutMs: 15_000 })) {
    listed++;
    if (await recordAndQueue(kv, event, 'catch-up')) queued++;
  }
  return { listed, queued };
}
