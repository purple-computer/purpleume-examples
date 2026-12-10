// What the app says about errors and the end of a meeting. Type imports only,
// so the tests run it in Node.
import type { DisconnectReason } from '@purpleume/react-native';

/** An error of the SDK (a PurpleumeError, with its code) or of the meeting server, in a sentence. */
export function describeError(err: unknown): string {
  const e = err as { code?: unknown; message?: unknown; reason?: unknown } | null;
  switch (e?.code) {
    case 'limit_exceeded':
      return e.reason === 'spending_limit'
        ? 'The meeting is not available: the account reached its monthly spending limit.'
        : 'This meeting is full for the plan of the account that runs it.';
    case 'device_permission_denied':
      return 'Allow the camera and the microphone for this app in the system settings.';
    case 'device_not_found':
      return 'No camera or microphone on this device. You can still see and hear the others.';
    case 'forbidden':
      return 'Not allowed: the server has muted this, or the token does not allow it.';
  }
  if (typeof e?.code === 'string') return `${e.code}: ${String(e.message)}`;
  return err instanceof Error ? err.message : String(err);
}

/** Why the meeting ended for you, in a sentence. */
export function describeLeft(reason: DisconnectReason, errorReason?: string): string {
  if (errorReason === 'spending_limit') return 'The meeting ended: the account reached its monthly spending limit.';
  switch (reason) {
    case 'client_initiated':
      return 'You left the meeting.';
    case 'kicked':
      return 'You were removed from the meeting.';
    case 'room_closed':
      return 'The meeting was closed.';
    case 'replaced':
      return 'You joined this meeting from another device.';
    case 'reconnect_failed':
      return 'The connection was lost.';
    default:
      return `The meeting ended: ${reason}.`;
  }
}
