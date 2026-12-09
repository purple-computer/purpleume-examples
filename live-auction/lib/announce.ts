import { ApiError } from '@purpleume/server';

import { ROOM, type AuctionState } from './auction';
import { rest } from './purpleume';

/**
 * Sends the auction's state to everyone in the room. Sent by the server, it
 * arrives without `from`: the pages apply only such messages, so a bidder
 * cannot announce a bid of their own.
 */
export async function announce(state: AuctionState): Promise<boolean> {
  try {
    await rest().rooms.sendMessage(ROOM, { topic: 'auction', payload: JSON.stringify(state) });
    return true;
  } catch (err) {
    // not_found: nobody is in the room. Pages load the state when they join.
    if (err instanceof ApiError && err.code === 'not_found') return false;
    throw err;
  }
}
