// Booth visits, counted from purpleUMe's participant.joined webhooks.
import { verifyWebhookRequest, WebhookSignatureError } from '@purpleume/server';
import type { HeadersLike, WebhookEvent } from '@purpleume/server';

import { boothIdOfRoom } from './event';
import type { Kv } from './kv';
import { BOOTHS, roleOf } from './program';

const WEEK = 7 * 24 * 3600;

export async function handleWebhook(rawBody: string, headers: HeadersLike, secret: string, store: Kv, now?: Date): Promise<{ status: number; note: string }> {
  let event: WebhookEvent;
  try {
    // The signature covers the exact bytes of the body.
    event = verifyWebhookRequest(rawBody, headers, secret, now ? { now } : {});
  } catch (err) {
    if (err instanceof WebhookSignatureError) return { status: 400, note: `bad signature: ${err.reason}` };
    throw err;
  }
  // Deliveries can repeat: the event id is remembered for a week.
  if (!(await store.add(`event:${event.id}`, 1, WEEK))) return { status: 200, note: 'duplicate' };

  if (event.type === 'participant.joined') {
    const booth = boothIdOfRoom(event.data.room.name);
    const { identity } = event.data.participant;
    // The sponsor's own staff are not visitors.
    if (!booth || roleOf(identity) === 'staff') return { status: 200, note: 'ignored' };
    await store.incr(`visits:${booth}`);
    if (await store.add(`visitor:${booth}:${identity}`, 1, WEEK)) await store.incr(`unique:${booth}`);
    return { status: 200, note: 'visit' };
  }
  // Other event types, and types added later, are accepted and ignored.
  return { status: 200, note: 'ignored' };
}

export async function visits(store: Kv): Promise<{ id: string; sponsor: string; visits: number; unique: number }[]> {
  return Promise.all(
    BOOTHS.map(async (b) => ({
      id: b.id,
      sponsor: b.sponsor,
      visits: Number((await store.get<number>(`visits:${b.id}`)) ?? 0),
      unique: Number((await store.get<number>(`unique:${b.id}`)) ?? 0),
    })),
  );
}
