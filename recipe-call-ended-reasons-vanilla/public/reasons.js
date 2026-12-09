// Why the call ended, in words, and what the user can do next.
//
// No SDK import: index.html passes the payloads of `disconnected`,
// `participantLeft` and `message`, and the tests pass plain objects. The
// reasons may grow in later versions of the SDK, so every switch has a default.

/** The topic your server explains a removal on, just before it removes. */
export const TOPIC = 'end-reason';

/** The sentence in a message from your server on TOPIC, or null. */
export function endNote({ topic, payload, from }) {
  // Only your server sends without `from`. A participant could send anything
  // on this topic, so their messages are ignored.
  if (topic !== TOPIC || from) return null;
  try {
    const { text } = JSON.parse(payload);
    return typeof text === 'string' && text.trim() ? text.trim().slice(0, 300) : null;
  } catch {
    return null;
  }
}

// purpleume:excerpt start
/**
 * The end screen for `disconnected` ({ reason, error }): a title, a sentence,
 * and whether a Rejoin button can work. `note` is your server's sentence, if
 * one arrived before the end.
 */
export function endScreen({ reason, error }, note = null) {
  const s = screenFor(reason, error);
  return note ? { ...s, detail: note } : s;
}

function screenFor(reason, error) {
  switch (reason) {
    case 'client_initiated':
      return { title: 'You left the call', detail: 'Thanks for joining.', rejoin: true };
    case 'kicked':
      // error.reason tells a removal through the REST API from moderation.
      if (error?.reason === 'moderation') {
        return { title: 'You were removed from the call', detail: 'Your video was flagged by moderation.', rejoin: false };
      }
      if (error?.reason === 'banned') {
        return { title: 'You were removed from the call', detail: 'You cannot join this call again.', rejoin: false };
      }
      return { title: 'You were removed from the call', detail: 'A host removed you.', rejoin: false };
    case 'room_closed':
      return { title: 'The call has ended', detail: 'The host ended the call for everyone.', rejoin: false };
    case 'replaced':
      return { title: 'You joined from another window or device', detail: 'The call continues there.', rejoin: false };
    case 'forbidden':
      return { title: 'You cannot join this call', detail: error?.reason ? `Reason: ${error.reason}.` : '', rejoin: false };
    case 'unauthorized':
      return { title: 'Your access to this call has ended', detail: 'Sign in again to rejoin.', rejoin: true };
    case 'reconnect_failed':
      return { title: 'The connection was lost', detail: 'Reconnecting did not work. Check your network and rejoin.', rejoin: true };
    case 'region_at_capacity':
      return { title: 'The service is busy', detail: 'Try again in a minute.', rejoin: true };
    default:
      return { title: 'The call ended', detail: `Reason: ${reason}.`, rejoin: true };
  }
}
// purpleume:excerpt end

/** A line in the call when someone else leaves (`participantLeft`). */
export function leftNotice(name, reason) {
  switch (reason) {
    case 'left': return `${name} left`;
    case 'kicked': return `${name} was removed`;
    case 'banned': return `${name} was removed and cannot rejoin`;
    case 'moderation': return `${name} was removed by moderation`;
    case 'timeout': return `${name} lost their connection`;
    case 'replaced': return `${name} moved to another device`;
    case 'reconnect': return `${name} left while you were reconnecting`;
    default: return `${name} left`;
  }
}
