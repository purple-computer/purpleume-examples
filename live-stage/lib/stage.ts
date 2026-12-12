// Moving guests between the stage and the audience. Server-side only.
import { ApiError } from '@purpleume/server';

import { purpleume, stageRoom, store } from './server';

/**
 * Sends a guest back to the audience: the store first, so that the token the
 * page asks for next is a view-only one, then out of the room. With
 * `ban: true` the stage identity cannot join again until its tokens expire,
 * so a stage token the page still holds is of no use. The page rejoins with
 * the viewer's own identity, view-only.
 */
export async function sendToAudience(viewerId: string): Promise<boolean> {
  const identity = await store().sendBack(viewerId);
  if (!identity) return false;
  try {
    await purpleume().participants.remove(stageRoom(), identity, { ban: true });
  } catch (err) {
    // not_found: they had already left the room, or never joined it.
    if (!(err instanceof ApiError && err.code === 'not_found')) throw err;
  }
  return true;
}
