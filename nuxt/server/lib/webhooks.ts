// What POST /api/webhooks does with a delivery, with no Nuxt or h3 in it, so
// the tests can call it with deliveries they sign themselves.
import { verifyWebhookRequest, WebhookSignatureError, type WebhookEvent } from '@purpleume/server';

type Headers = Record<string, string | undefined>;
export type Log = (line: string) => void;

// Deliveries can repeat (retries, resends): each event id is handled once.
// Kept in memory for a day; with more than one server instance, keep the ids
// in your database instead.
const seen = new Map<string, number>();
const KEEP_MS = 24 * 60 * 60 * 1000;
function firstTime(id: string, now = Date.now()): boolean {
  if (seen.size > 10_000) for (const [k, t] of seen) if (t < now - KEEP_MS) seen.delete(k);
  if (seen.has(id)) return false;
  seen.set(id, now);
  return true;
}

/** Who is in which room, as the webhooks tell it. Replace with your database. */
export const presence = new Map<string, Set<string>>();

/** Handles one verified event. */
export function onEvent(event: WebhookEvent, log: Log = console.log): void {
  switch (event.type) {
    case 'participant.joined': {
      const { room, participant } = event.data;
      if (!presence.has(room.name)) presence.set(room.name, new Set());
      presence.get(room.name)!.add(participant.identity);
      log(`${participant.name ?? participant.identity} joined ${room.name}`);
      break;
    }
    case 'participant.left': {
      const { room, participant, reason, durationSeconds } = event.data;
      presence.get(room.name)?.delete(participant.identity);
      if (presence.get(room.name)?.size === 0) presence.delete(room.name);
      log(`${participant.name ?? participant.identity} left ${room.name} (${reason ?? 'left'}, ${durationSeconds ?? 0} s)`);
      break;
    }
    default:
      // Other events this endpoint is subscribed to, and types newer than this SDK.
      break;
  }
}

/** The status to answer for one delivery. */
export function receive(rawBody: string | Uint8Array, headers: Headers, secret: string, log: Log = console.log): 204 | 400 | 500 {
  if (!secret) {
    console.error('Set PURPLEUME_WEBHOOK_SECRET to receive webhooks (see .env.example).');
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
  if (firstTime(event.id)) onEvent(event, log);
  return 204;
}
