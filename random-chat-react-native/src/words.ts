// What the app says about the room's events. Type imports only, so the tests
// run it in Node.
import type { DisconnectReason, ParticipantLeftReason } from '@purpleume/react-native';

/** Why the other person is gone, in words. */
export function peerLeftNote(reason: ParticipantLeftReason | undefined): string {
  switch (reason) {
    case 'kicked':
    case 'banned':
    case 'moderation':
      return 'The other person was removed.';
    case 'timeout':
      return 'The other person lost their connection.';
    default:
      return 'The other person left.';
  }
}

/**
 * What to do when our own connection to the room ended: look for someone
 * else, or stop. Removed by the server (reported, or flagged by moderation)
 * means stop: matching would refuse us anyway.
 */
export function afterDisconnect(reason: DisconnectReason, errorReason: string | undefined): { stop: boolean; note: string } {
  if (errorReason === 'spending_limit') return { stop: true, note: SPENDING_LIMIT_NOTE };
  if (reason === 'kicked') return { stop: true, note: `You were removed from the call${errorReason ? ` (${errorReason})` : ''}.` };
  return { stop: false, note: `The call ended: ${reason}.` };
}

export const SPENDING_LIMIT_NOTE = 'Video chat is not available right now: this service reached its monthly spending limit. Try again later.';
