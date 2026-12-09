// Who watched, for the keepsake page: purpleUMe's participant.joined webhooks
// for the ceremony room.
import { verifyWebhookRequest, WebhookSignatureError } from '@purpleume/server';
import type { HeadersLike, WebhookEvent } from '@purpleume/server';

import type { Kv } from './kv';
import { GUEST_PREFIX } from './shared';

export interface Visit {
  identity: string;
  /** The names in the token: what the guests typed. */
  names?: string;
  /** Unix seconds, from the event. */
  at: number;
}

const KEEP = 2000;

export async function handleWebhook(rawBody: string, headers: HeadersLike, secret: string, store: Kv, room: string, now?: Date): Promise<{ status: number; note: string }> {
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

  if (event.type === 'participant.joined' && event.data.room.name === room && event.data.participant.identity.startsWith(GUEST_PREFIX)) {
    const { identity, name } = event.data.participant;
    await store.push(`watched:${room}`, { identity, names: name, at: event.created } satisfies Visit, KEEP);
    return { status: 200, note: 'recorded' };
  }
  // Other rooms and event types, and types added later, are accepted and ignored.
  return { status: 200, note: 'ignored' };
}

/** The household id inside a viewer's identity: guest-<household>-<session>. */
export function householdOf(identity: string): string {
  return identity.slice(GUEST_PREFIX.length).replace(/-[0-9a-f]{8}$/, '');
}

/** Households that watched, each with the names that came and when they first joined. */
export async function watched(store: Kv, room: string): Promise<{ household: string; names: string[]; firstJoined: number }[]> {
  const byHousehold = new Map<string, { household: string; names: string[]; firstJoined: number }>();
  const visits = (await store.list<Visit>(`watched:${room}`)).sort((a, b) => a.at - b.at);
  for (const v of visits) {
    const id = householdOf(v.identity);
    const h = byHousehold.get(id) ?? { household: id, names: [], firstJoined: v.at };
    if (v.names && !h.names.includes(v.names)) h.names.push(v.names);
    h.firstJoined = Math.min(h.firstJoined, v.at);
    byHousehold.set(id, h);
  }
  return [...byHousehold.values()].sort((a, b) => a.firstJoined - b.firstJoined);
}
