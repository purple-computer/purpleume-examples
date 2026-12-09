// What the teacher's Allow to speak, Stop speaking and End class do, with no
// SvelteKit in it, so the tests can run them against a stand-in for
// purpleUMe's REST API.
import { ApiError, type PurpleumeClient } from '@purpleume/server';

import type { Store } from './store.ts';

export type SpeakResult = { status: 404 | 410 } | { status: 200; delivered: boolean };

/**
 * Lets a student speak, or stops them.
 *
 * A token's grants are fixed for the connection it opens: there is no call
 * that changes them while the student is connected. So the server records the
 * decision and tells the student's page with a message; the page then joins
 * again with a new token, which carries the new grants.
 */
export async function setSpeaking(store: Store, api: PurpleumeClient, code: string, identity: unknown, allowed: boolean): Promise<SpeakResult> {
  if (typeof identity !== 'string' || !(await store.isStudent(code, identity))) return { status: 404 };
  const info = await store.getClass(code);
  if (!info) return { status: 410 };

  await store.setAllowed(code, identity, allowed);

  // Stopping does not wait for the student's page: from now on the room
  // forwards nothing this identity publishes, also from a page that does not
  // play along. Allowing again lifts that first.
  const muted = await ignoreAbsent(() => api.participants.mute(info.room, identity, { muted: !allowed, sources: ['camera', 'microphone'] }));

  // Sent by the server, so it arrives without `from`: the student's page
  // trusts only such messages for this topic.
  const delivered = await ignoreAbsent(() =>
    api.rooms.sendMessage(info.room, { topic: 'speak', payload: JSON.stringify({ allowed }), to: [identity] }),
  );
  return { status: 200, delivered: delivered && muted };
}

/**
 * Ends the class. The code goes first, so that nobody gets a new token for the
 * room, then closing the room disconnects everyone.
 */
export async function endClass(store: Store, api: PurpleumeClient, code: string): Promise<void> {
  const info = await store.getClass(code);
  await store.endClass(code);
  // not_found: nobody was in the room.
  if (info) await ignoreAbsent(() => api.rooms.close(info.room));
}

/** Runs a REST call; false when the student (or the room) is not there right now. */
async function ignoreAbsent(call: () => Promise<void>): Promise<boolean> {
  try {
    await call();
    return true;
  } catch (err) {
    if (err instanceof ApiError && err.code === 'not_found') return false;
    throw err;
  }
}
