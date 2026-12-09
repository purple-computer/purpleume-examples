// purpleUMe's webhook: who joined and left each private room, for the owner's
// attendance list.
import { verifyWebhookRequest, WebhookSignatureError } from '@purpleume/server';
import type { HeadersLike, WebhookEvent } from '@purpleume/server';

import { groupOfRoom } from './groups';
import type { Kv } from './kv';

export interface Attendance {
  type: 'joined' | 'left';
  identity: string;
  name?: string;
  /** Unix seconds, from the event. */
  at: number;
}

/** Entries kept per group, newest first. */
export const KEEP = 50;

export async function handleWebhook(rawBody: string, headers: HeadersLike, secret: string, kv: Kv, now?: Date): Promise<{ status: number; note: string }> {
  let event: WebhookEvent;
  try {
    // The signature covers the exact bytes of the body.
    event = verifyWebhookRequest(rawBody, headers, secret, now ? { now } : {});
  } catch (err) {
    if (err instanceof WebhookSignatureError) return { status: 400, note: `bad signature: ${err.reason}` };
    throw err;
  }
  // Deliveries can repeat: the event id is remembered for a week.
  if (!(await kv.add(`event:${event.id}`, 1, 7 * 24 * 3600))) return { status: 200, note: 'duplicate' };

  if (event.type === 'participant.joined' || event.type === 'participant.left') {
    const groupId = groupOfRoom(event.data.room.name);
    if (groupId) {
      const { identity, name } = event.data.participant;
      const entry: Attendance = { type: event.type === 'participant.joined' ? 'joined' : 'left', identity, name, at: event.created };
      await kv.push(`attendance:${groupId}`, entry, KEEP);
      return { status: 200, note: entry.type };
    }
  }
  // Other event types, and types added later, are accepted and ignored.
  return { status: 200, note: 'ignored' };
}
