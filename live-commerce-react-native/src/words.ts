// What the app says about errors and the end of the show. Type imports only,
// so the tests run it in Node.
import type { DisconnectReason } from '@purpleume/react-native';

/** An error of the SDK (a PurpleumeError, with its code) or of the show server, in a sentence. */
export function describeError(err: unknown): string {
  const e = err as { code?: unknown; message?: unknown; reason?: unknown } | null;
  switch (e?.code) {
    case 'limit_exceeded':
      return e.reason === 'spending_limit'
        ? 'The show is not available: the account reached its monthly spending limit.'
        : 'The show is full for the plan of the account that runs it.';
    case 'device_permission_denied':
      return 'Allow the camera and the microphone for this app in the system settings to go live.';
    case 'device_not_found':
      return 'No camera on this device. Host from a phone or the emulator.';
  }
  if (typeof e?.code === 'string') return `${e.code}: ${String(e.message)}`;
  return err instanceof Error ? err.message : String(err);
}

/** Why the show ended for you, in a sentence. */
export function describeLeft(reason: DisconnectReason, errorReason?: string): string {
  if (errorReason === 'spending_limit') return 'The show ended: the account reached its monthly spending limit.';
  switch (reason) {
    case 'client_initiated':
      return 'You left the show.';
    case 'kicked':
      return 'You were removed from the show.';
    case 'room_closed':
      return 'The show has ended.';
    case 'replaced':
      return 'You joined the show from another device.';
    case 'reconnect_failed':
      return 'The connection was lost.';
    default:
      return `The show ended for you: ${reason}.`;
  }
}
