// Why the call ended, in words, and what the user can do next. No React here:
// App.tsx passes what `onDisconnected` and `useRoomEvent` give it, and the
// tests pass plain values. The reasons may grow in later versions of the SDK,
// so every switch has a default.

/** The topic your server explains a removal on, just before it removes. */
export const TOPIC = 'end-reason';

export interface EndScreen {
  title: string;
  detail: string;
  /** Whether joining again can work. */
  rejoin: boolean;
}

/** The sentence in a message from your server on TOPIC, or null. */
export function endNote(m: { topic?: string; payload: string; from?: unknown }): string | null {
  // Only your server sends without `from`. Should a participant send on this
  // topic, the message is ignored.
  if (m.topic !== TOPIC || m.from) return null;
  try {
    const { text } = JSON.parse(m.payload) as { text?: unknown };
    return typeof text === 'string' && text.trim() ? text.trim().slice(0, 300) : null;
  } catch {
    return null;
  }
}

// purpleume:excerpt start
/**
 * The end screen for the reason of `onDisconnected`. `why` is `error.reason`
 * when the room ended with an error (`moderation`, `banned`,
 * `spending_limit`...), and `note` your server's sentence, if one arrived.
 */
export function endScreen(reason: string, why?: string, note?: string | null): EndScreen {
  const s = screenFor(reason, why);
  return note ? { ...s, detail: note } : s;
}

function screenFor(reason: string, why?: string): EndScreen {
  switch (reason) {
    case 'client_initiated':
      return { title: 'You left the call', detail: 'Thanks for joining.', rejoin: true };
    case 'kicked':
      // A removal through the REST API, the dashboard, or moderation.
      if (why === 'moderation') return { title: 'You were removed from the call', detail: 'Your video was flagged by moderation.', rejoin: false };
      if (why === 'banned') return { title: 'You were removed from the call', detail: 'You cannot join this call again.', rejoin: false };
      return { title: 'You were removed from the call', detail: 'A host removed you.', rejoin: false };
    case 'room_closed':
      return { title: 'The call has ended', detail: 'The host ended the call for everyone.', rejoin: false };
    case 'replaced':
      return { title: 'You joined from another window or device', detail: 'The call continues there.', rejoin: false };
    case 'forbidden':
      return { title: 'You cannot join this call', detail: why ? `Reason: ${why}.` : '', rejoin: false };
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

/** A short notice in the call when someone else leaves (`participantLeft`). */
export function leftNotice(name: string, reason: string | undefined): string {
  switch (reason) {
    case 'kicked': return `${name} was removed`;
    case 'banned': return `${name} was removed and cannot rejoin`;
    case 'moderation': return `${name} was removed by moderation`;
    case 'timeout': return `${name} lost their connection`;
    case 'replaced': return `${name} moved to another device`;
    case 'reconnect': return `${name} left while you were reconnecting`;
    default: return `${name} left`;
  }
}

/** The address of the end screen: the reason is in the URL, so a refresh shows the same screen. */
export function endedPath(reason: string, why?: string): string {
  const q = new URLSearchParams({ reason });
  // error.reason often repeats the reason itself (kicked, room_closed).
  if (why && why !== reason) q.set('why', why);
  return `/ended?${q}`;
}
