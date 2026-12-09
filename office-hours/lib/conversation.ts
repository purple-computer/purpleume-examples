// Ending a conversation: the entry first, so that nobody gets a new token for
// the room, then the room, which disconnects both sides.
import { ApiError } from '@purpleume/server';

import { rest } from './purpleume';
import { store } from './store';
import type { Entry } from './queue';

export async function endConversation(now = Date.now()): Promise<Entry | null> {
  const ended = await store().finishCurrent(now);
  if (ended?.room) {
    try {
      await rest().rooms.close(ended.room);
    } catch (err) {
      // not_found: both had already left, so the room had ended by itself.
      if (!(err instanceof ApiError && err.code === 'not_found')) throw err;
    }
  }
  return ended;
}
