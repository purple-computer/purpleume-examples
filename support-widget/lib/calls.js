import { purpleume, store } from './server.js';
import { roomOf } from './store.js';

/**
 * Ends a call: the ticket is marked ended, and when it had been answered, the
 * room is closed, which disconnects whoever is still in it.
 */
export async function endCall(id) {
  const before = await store().end(id);
  if (before?.state !== 'accepted') return;
  try {
    await purpleume().rooms.close(roomOf(id));
  } catch (err) {
    // not_found: everyone had already left, and the room ended by itself.
    if (err?.code !== 'not_found') console.error('closing the room failed:', err?.code ?? err);
  }
}
