// What the app says about errors and the end of the party. Type imports only,
// so the tests run it in Node.
import type { DisconnectReason } from '@purpleume/react-native';

/** An error of the SDK (a PurpleumeError, with its code) or of the party server, in a sentence. */
export function describeError(err: unknown): string {
  const e = err as { code?: unknown; message?: unknown; reason?: unknown } | null;
  switch (e?.code) {
    case 'limit_exceeded':
      return e.reason === 'spending_limit'
        ? 'The party is not available: the account reached its monthly spending limit.'
        : 'The party is full for the plan of the account that runs it.';
    case 'device_permission_denied':
      return 'Allow the camera and the microphone for this app in the system settings. You can still watch and hear the others.';
  }
  if (typeof e?.code === 'string') return `${e.code}: ${String(e.message)}`;
  return err instanceof Error ? err.message : String(err);
}

/** Why the party ended for you, in a sentence. */
export function describeLeft(reason: DisconnectReason, errorReason?: string): string {
  if (errorReason === 'spending_limit') return 'The party ended: the account reached its monthly spending limit.';
  switch (reason) {
    case 'client_initiated':
      return 'You left the party.';
    case 'kicked':
      return 'You were removed from the party.';
    case 'room_closed':
      return 'The party was closed.';
    case 'replaced':
      return 'You joined this party from another device.';
    case 'reconnect_failed':
      return 'The connection was lost.';
    default:
      return `The party ended: ${reason}.`;
  }
}

/** Seconds as m:ss. */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
