// The attendance report, built from purpleUMe's participant.joined and
// participant.left webhooks.
import { verifyWebhookRequest, WebhookSignatureError } from '@purpleume/server';
import type { HeadersLike, RawBody, WebhookEvent } from '@purpleume/server';

import type { Kv } from './kv.ts';

export interface Entry {
  type: 'joined' | 'left';
  identity: string;
  name?: string;
  /** Unix seconds, from the event. */
  at: number;
}

export interface Attendee {
  identity: string;
  name?: string;
  firstJoined: number;
  lastLeft: number | null;
  /** Seconds in the room, over every visit that has ended. */
  seconds: number;
  /** Still in the room as far as the events say. */
  present: boolean;
}

const KEEP = 2000;

export async function handleWebhook(rawBody: RawBody, headers: HeadersLike, secret: string, store: Kv, room: string, now?: Date): Promise<{ status: number; note: string }> {
  let event: WebhookEvent;
  try {
    // The signature covers the exact bytes of the body.
    event = verifyWebhookRequest(rawBody, headers, secret, now ? { now } : {});
  } catch (err) {
    if (err instanceof WebhookSignatureError) return { status: 400, note: `bad signature: ${err.reason}` };
    throw err;
  }
  // Deliveries can repeat: the event id is remembered for a week.
  if (!(await store.add(`event:${event.id}`, 1, 7 * 24 * 3600))) return { status: 200, note: 'duplicate' };

  if ((event.type === 'participant.joined' || event.type === 'participant.left') && event.data.room.name === room) {
    const { identity, name } = event.data.participant;
    const entry: Entry = { type: event.type === 'participant.joined' ? 'joined' : 'left', identity, name, at: event.created };
    await store.push(`attendance:${room}`, entry, KEEP);
    return { status: 200, note: entry.type };
  }
  // Other rooms and event types, and types added later, are accepted and ignored.
  return { status: 200, note: 'ignored' };
}

/** Who came, when, and for how long. Events can arrive out of order, so they are sorted first. */
export function summarize(entries: Entry[]): Attendee[] {
  const people = new Map<string, Attendee & { since: number | null }>();
  for (const e of [...entries].sort((a, b) => a.at - b.at || (a.type === 'joined' ? -1 : 1))) {
    const p = people.get(e.identity) ?? { identity: e.identity, name: e.name, firstJoined: e.at, lastLeft: null, seconds: 0, present: false, since: null };
    if (e.type === 'joined') {
      p.since = e.at;
      p.present = true;
    } else {
      if (p.since !== null) p.seconds += e.at - p.since;
      p.since = null;
      p.present = false;
      p.lastLeft = e.at;
    }
    people.set(e.identity, p);
  }
  return [...people.values()].map(({ since: _since, ...a }) => a);
}

export async function attendance(store: Kv, room: string): Promise<{ attendees: Attendee[] }> {
  return { attendees: summarize(await store.list<Entry>(`attendance:${room}`)) };
}
