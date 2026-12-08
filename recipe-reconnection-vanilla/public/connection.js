// What the page says while the SDK reconnects, and when the room has ended.
//
// No SDK import: index.html passes the payloads of the `reconnecting`,
// `reconnected` and `disconnected` events, and the tests pass plain objects.

/** The banner text for one `reconnecting` event ({ attempt, delayMs }). */
export function reconnectingText({ attempt, delayMs }) {
  const wait = delayMs >= 1000 ? `${(delayMs / 1000).toFixed(1)} s` : `${Math.round(delayMs)} ms`;
  return `Connection lost. Reconnecting, attempt ${attempt} (after ${wait})...`;
}

/** The short line after `reconnected` ({ resumed }). */
export function reconnectedText({ resumed }) {
  return resumed
    ? 'Back online. The call went on where it was.'
    : 'Back online as a new session. The others saw you leave and come back.';
}

/**
 * The end screen for a `disconnected` event ({ reason, error }): a title, a
 * sentence, whether a Rejoin button can work, and whether to point to the
 * network test. The reasons may grow in later versions, so there is a default.
 */
export function endScreen({ reason, error }) {
  switch (reason) {
    case 'client_initiated':
      return { title: 'You left the call', detail: '', rejoin: true, networkTest: false };
    case 'reconnect_failed':
      return {
        title: 'The connection could not be restored',
        detail: 'Reconnecting kept failing. Check your network, then join again.',
        rejoin: true,
        networkTest: true,
      };
    case 'unauthorized':
      return {
        title: 'Your access to this call has ended',
        detail: 'The server refused the token. Sign in again and rejoin.',
        rejoin: true,
        networkTest: false,
      };
    case 'kicked':
      return { title: 'You were removed from the call', detail: '', rejoin: false, networkTest: false };
    case 'room_closed':
      return { title: 'The call has ended', detail: 'The room was closed.', rejoin: false, networkTest: false };
    case 'replaced':
      return { title: 'You joined from somewhere else', detail: 'This window was disconnected.', rejoin: false, networkTest: false };
    case 'forbidden':
      return {
        title: 'You cannot be in this call',
        detail: error?.reason ? `The server said: ${error.reason}.` : '',
        rejoin: false,
        networkTest: false,
      };
    case 'region_at_capacity':
      return { title: 'The service is busy', detail: 'Try again in a minute.', rejoin: true, networkTest: false };
    default:
      return { title: 'The call ended', detail: `Reason: ${reason}.`, rejoin: true, networkTest: false };
  }
}
