// The attendance report, built from purpleUMe's participant.joined and
// participant.left webhooks.
import { verifyWebhookRequest, WebhookSignatureError } from '@purpleume/server';

const KEEP = 2000;
const WEEK = 7 * 24 * 3600;

/** Verifies one delivery on its exact bytes and records joins and leaves of `room`. */
export async function handleWebhook(rawBody, headers, secret, store, room, now) {
  let event;
  try {
    event = verifyWebhookRequest(rawBody, headers, secret, now ? { now } : {});
  } catch (err) {
    if (err instanceof WebhookSignatureError) return { status: 400, note: `bad signature: ${err.reason}` };
    throw err;
  }
  // Deliveries can repeat: the event id is remembered for a week.
  if (!(await store.add(`event:${event.id}`, 1, WEEK))) return { status: 200, note: 'duplicate' };

  if ((event.type === 'participant.joined' || event.type === 'participant.left') && event.data.room.name === room) {
    const { identity, name } = event.data.participant;
    const entry = { type: event.type === 'participant.joined' ? 'joined' : 'left', identity, name, at: event.created };
    await store.push(`attendance:${room}`, entry, KEEP);
    return { status: 200, note: entry.type };
  }
  // Other rooms and event types, and types added later, are accepted and ignored.
  return { status: 200, note: 'ignored' };
}

/** Who came, when, and for how long. Deliveries can come out of order, so the entries are sorted first. */
export function summarize(entries) {
  const people = new Map();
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

export async function attendance(store, room) {
  return { attendees: summarize(await store.list(`attendance:${room}`)) };
}
