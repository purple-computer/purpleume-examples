// Ending talks: the record first, so nobody gets a new token for the room,
// then the room, which disconnects both sides.
import { endTalks, type Talk } from './fair';
import { notFound, rest } from './purpleume';

export async function endAndClose(match: (t: Talk) => boolean, now = Date.now()): Promise<Talk[]> {
  const ended = await endTalks(match, now);
  for (const t of ended) {
    try {
      await rest().rooms.close(t.room);
    } catch (err) {
      // not_found: both had already left, so the room had ended by itself.
      if (!notFound(err)) throw err;
    }
  }
  return ended;
}

/**
 * The booth's time limit. The pages ask every few seconds, and each request
 * ends the talks that ran over; on a long-running server a timer would do.
 */
export function expire(now = Date.now()): Promise<Talk[]> {
  return endAndClose((t) => now >= t.endsAt, now);
}
