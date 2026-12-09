import type { Store } from './store.ts';

/**
 * Closes the room of every paid booking whose time is over: purpleUMe
 * disconnects whoever is still in it. Their tokens have expired by then
 * (rules.ts), and the token endpoint refuses new ones, so nobody can join
 * again. Safe to run often and from several places at once.
 *
 * `closeRoom` is `rooms.close` of the REST API in the application, a stub in the
 * tests.
 */
export async function closeEndedRooms(store: Store, closeRoom: (room: string) => Promise<void>, now: number): Promise<number> {
  let closed = 0;
  for (const booking of await store.dueToClose(now)) {
    try {
      await closeRoom(booking.room);
    } catch (err) {
      // not_found: nobody is in the room, so there is nothing to close.
      // Anything else (a network error) is tried again on the next run.
      if ((err as { code?: string }).code !== 'not_found') {
        console.error(`closing room ${booking.room}:`, err);
        continue;
      }
    }
    await store.markClosed(booking.id);
    console.log(JSON.stringify({ event: 'room_closed', booking: booking.id, room: booking.room }));
    closed++;
  }
  return closed;
}
