// Caught errors narrowed by their code, for a message that says what to do.
import { PurpleumeError } from '@purpleume/rtc';

/** A message for the person in front of the screen, by error code. */
export function describe(err: unknown): string {
  if (err instanceof PurpleumeError) {
    switch (err.code) {
      case 'device_permission_denied':
        return 'Allow the camera and microphone for this site, then join again.';
      case 'device_not_found':
        return 'No camera or microphone was found.';
      case 'device_in_use':
        return 'Another application is using the camera or microphone.';
      case 'limit_exceeded':
        return err.limit === 'room_participants' ? 'This room is full.' : `A plan limit was reached (${err.limit ?? 'unknown'}).`;
      case 'unauthorized':
      case 'invalid_token':
        return 'The token was refused. Check PURPLEUME_API_SECRET on the server.';
      case 'connection_failed':
      case 'timeout':
        return 'Could not reach purpleUMe. Run the network test at https://purpleume.com/network-test/.';
      default:
        return `${err.code}: ${err.message}`;
    }
  }
  return err instanceof Error ? err.message : String(err);
}
