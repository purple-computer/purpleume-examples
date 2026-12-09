// What the queue listener does with each event. Queue messages, like webhook
// deliveries, can arrive more than once and out of order, so every write
// keeps the newest state and running an event twice changes nothing.
import type { WebhookEvent } from '@purpleume/server';

type Presence = { inRoom: boolean; created: number };

/** Posts a line to your team chat's incoming webhook: Slack, Google Chat, or any that takes {"text": ...}. */
export type Notify = (text: string) => Promise<void>;

export function chatNotifier(url: string | undefined): Notify {
  return async (text) => {
    if (!url) return;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text }),
      signal: AbortSignal.timeout(10_000),
    });
    await res.body?.cancel();
    // Thrown, the queue tries the message again later.
    if (!res.ok) throw new Error(`team chat answered ${res.status}`);
  };
}

/** The people in a room, as the events have told so far. */
export async function participantsIn(kv: Deno.Kv, room: string): Promise<string[]> {
  const out: string[] = [];
  for await (const e of kv.list<Presence>({ prefix: ['presence', room] })) {
    if (e.value.inRoom) out.push(String(e.key[2]));
  }
  return out;
}

/** Sets one person's presence, unless a newer event already did. */
async function setPresence(kv: Deno.Kv, room: string, identity: string, next: Presence): Promise<void> {
  const key = ['presence', room, identity];
  for (;;) {
    const current = await kv.get<Presence>(key);
    if (current.value && current.value.created > next.created) return;
    const ok = await kv.atomic().check(current).set(key, next, { expireIn: 7 * 24 * 3600 * 1000 }).commit();
    if (ok.ok) return;
  }
}

export async function handleEvent(kv: Deno.Kv, event: WebhookEvent, notify: Notify): Promise<void> {
  switch (event.type) {
    case 'room.started':
      await notify(`Room ${event.data.room.name} has started.`);
      break;
    case 'participant.joined':
    case 'participant.left': {
      const room = event.data.room.name;
      const inRoom = event.type === 'participant.joined';
      await setPresence(kv, room, event.data.participant.identity, { inRoom, created: event.created });
      console.log(`${room}: ${(await participantsIn(kv, room)).length} in the room`);
      break;
    }
    case 'room.finished':
      // Everyone has left. Entries newer than the end belong to the next session of the same name.
      for await (const e of kv.list<Presence>({ prefix: ['presence', event.data.room.name] })) {
        if (e.value.created <= event.created) await kv.atomic().check(e).delete(e.key).commit();
      }
      console.log(`${event.data.room.name}: finished after ${event.data.usage?.durationSeconds ?? '?'} s`);
      break;
    default:
      // Every other type, and the types added later, are accepted and ignored.
      console.log(`${event.type} ${event.id}`);
  }
}
