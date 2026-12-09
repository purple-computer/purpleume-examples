// Taking a member out of session rooms with the REST API.
import { ApiError } from '@purpleume/server';

import type { Rest } from './purpleume';
import { doorOf, roomOf, type Session } from './salon';

async function remove(rest: Rest, room: string, identity: string, ban: boolean): Promise<void> {
  try {
    await rest.participants.remove(room, identity, { ban });
  } catch (err) {
    // not_found: they were not in the room, or nobody was.
    if (!(err instanceof ApiError && err.code === 'not_found')) throw err;
  }
}

/** Removes and bans a member from one session's room. */
export const removeWithBan = (rest: Rest, session: Session, identity: string) => remove(rest, roomOf(session), identity, true);

/** A membership ended: out of every session that is open now. */
export async function removeFromOpenSessions(rest: Rest, sessions: Session[], identity: string, now: number): Promise<void> {
  for (const s of sessions) if (doorOf(s, now) === 'open') await remove(rest, roomOf(s), identity, false);
}
