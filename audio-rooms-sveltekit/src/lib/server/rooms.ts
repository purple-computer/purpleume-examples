// What the host can do, with purpleUMe's REST API. The form actions in
// src/routes/rooms/[id]/+page.server.ts check the session and call these.
import { ApiError } from '@purpleume/server';
import type { PurpleumeClient } from '@purpleume/server';

import type { AudioRoom, Store } from './store.ts';

/** A participant who is not in the room any more: nothing to do. */
function gone(err: unknown): boolean {
  return err instanceof ApiError && err.status === 404;
}

async function ignoreGone(work: Promise<unknown>): Promise<void> {
  try {
    await work;
  } catch (err) {
    if (!gone(err)) throw err;
  }
}

/**
 * Invite a listener to speak: record the promotion first, so the token route
 * gives them a speaker token, then tell their page. The message comes from
 * the REST API, so it arrives without `from`: a listener cannot send one to
 * another listener and pretend to be the host.
 */
export async function invite(store: Store, api: PurpleumeClient, room: AudioRoom, identity: string): Promise<void> {
  await store.setRole(room.id, identity, 'speaker');
  await api.rooms.sendMessage(room.id, { topic: 'invite', payload: 'speak', to: [identity] });
}

/** Mute or unmute a speaker's microphone. A mute from the server holds until the room closes, and only the server can lift it. */
export async function mute(api: PurpleumeClient, room: AudioRoom, identity: string, muted: boolean): Promise<void> {
  await api.participants.mute(room.id, identity, { muted, sources: ['microphone'] });
}

/**
 * Move a speaker back to the audience: record it, then take them out of the
 * room without a ban. Their page connects again and the token route gives
 * them a listener token.
 */
export async function moveToAudience(store: Store, api: PurpleumeClient, room: AudioRoom, identity: string): Promise<void> {
  await store.setRole(room.id, identity, 'listener');
  await ignoreGone(api.participants.remove(room.id, identity));
}

/** Remove someone for good: no more tokens for this room, and a ban for the token they hold. */
export async function removeFromRoom(store: Store, api: PurpleumeClient, room: AudioRoom, identity: string): Promise<void> {
  await store.markRemoved(room.id, identity);
  await ignoreGone(api.participants.remove(room.id, identity, { ban: true }));
}

/** End the room for everyone: close it on purpleUMe and forget it here. */
export async function endRoom(store: Store, api: PurpleumeClient, room: AudioRoom): Promise<void> {
  await store.deleteRoom(room.id);
  await ignoreGone(api.rooms.close(room.id));
}
