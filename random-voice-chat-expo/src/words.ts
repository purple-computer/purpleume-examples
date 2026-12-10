// What the app does and says after the room's events. Type imports only, so
// the tests run it in Node.
import type { DisconnectReason, ParticipantLeftReason } from '@purpleume/react-native';

/**
 * The stranger left the room. Their network dropped (`timeout`, `reconnect`):
 * wait a little for them to come back. Anything else: look for someone new.
 */
export function afterPeerLeft(reason: ParticipantLeftReason | undefined): { wait: boolean; note: string } {
  if (reason === 'timeout' || reason === 'reconnect') return { wait: true, note: "The stranger's connection dropped. Waiting for them to come back..." };
  if (reason === 'kicked' || reason === 'banned') return { wait: false, note: 'The stranger was removed.' };
  return { wait: false, note: 'The stranger left.' };
}

/** Our own connection ended: removed by the server (reported) stops; anything else searches again. */
export function afterDisconnect(reason: DisconnectReason, errorReason: string | undefined): { stop: boolean; note: string } {
  if (errorReason === 'spending_limit') return { stop: true, note: SPENDING_LIMIT_NOTE };
  if (reason === 'kicked') return { stop: true, note: `You were removed from the call${errorReason ? ` (${errorReason})` : ''}.` };
  return { stop: false, note: `The call ended: ${reason}.` };
}

export const SPENDING_LIMIT_NOTE = 'Voice chat is not available right now: this service reached its monthly spending limit. Try again later.';
