// What keeps the evening on time, run every few seconds by the teacher's page
// and every minute by a scheduler: the two-minute warning into each slot's
// room, then closing the room at the slot's end.
import { ApiError } from '@purpleume/server';

import type { Kv } from './kv';
import type { Rest } from './purpleume';
import { listSlots, roomOf, updateSlot, WARNING_SECONDS } from './slots';

/** not_found: nobody is in the room, so it is not open. That is fine here. */
async function unlessNotFound(run: () => Promise<void>): Promise<void> {
  try {
    await run();
  } catch (err) {
    if (!(err instanceof ApiError && err.code === 'not_found')) throw err;
  }
}

export async function tick(kv: Kv, rest: Rest, now: number): Promise<{ warned: string[]; closed: string[] }> {
  const warned: string[] = [];
  const closed: string[] = [];
  for (const slot of await listSlots(kv)) {
    if (!slot.booking || slot.closedAt) continue;
    if (now >= slot.end) {
      // The end: closing the room disconnects both, and the next slot starts on time.
      await unlessNotFound(() => rest.rooms.close(roomOf(slot)));
      await updateSlot(kv, slot.id, (s) => ({ ...s, closedAt: now }));
      closed.push(slot.id);
    } else if (!slot.warnedAt && now >= slot.end - WARNING_SECONDS * 1000) {
      // A message from the server: no sender, on the topic "timer".
      const payload = JSON.stringify({ type: 'warning', endsAt: slot.end });
      await unlessNotFound(() => rest.rooms.sendMessage(roomOf(slot), { topic: 'timer', payload }));
      await updateSlot(kv, slot.id, (s) => ({ ...s, warnedAt: now }));
      warned.push(slot.id);
    }
  }
  return { warned, closed };
}

/** Next: closes the current slot's room now and lets the next booked family in early. */
export async function next(kv: Kv, rest: Rest, currentId: string | undefined, nextId: string | undefined, now: number): Promise<void> {
  if (currentId) {
    await unlessNotFound(() => rest.rooms.close(roomOf({ id: currentId })));
    await updateSlot(kv, currentId, (s) => ({ ...s, closedAt: now }));
  }
  if (nextId) await updateSlot(kv, nextId, (s) => ({ ...s, openedAt: now }));
}
