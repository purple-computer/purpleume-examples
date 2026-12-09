// What the page says while the SDK reconnects and when the room has ended.
// No SDK calls: the components pass the payloads of the `reconnecting`,
// `reconnected` and `disconnected` events, and the tests pass plain objects.
import type { DisconnectReason } from '@purpleume/rtc';

export type Banner =
  | { kind: 'none' }
  | { kind: 'reconnecting'; attempt: number; delayMs: number }
  | { kind: 'back'; resumed: boolean };

export type BannerEvent =
  | { type: 'reconnecting'; attempt: number; delayMs: number }
  | { type: 'reconnected'; resumed: boolean }
  | { type: 'hide' };

export function bannerReducer(_: Banner, e: BannerEvent): Banner {
  if (e.type === 'reconnecting') return { kind: 'reconnecting', attempt: e.attempt, delayMs: e.delayMs };
  if (e.type === 'reconnected') return { kind: 'back', resumed: e.resumed };
  return { kind: 'none' };
}

export function bannerText(b: Banner): string | null {
  if (b.kind === 'reconnecting') {
    const wait = b.delayMs >= 1000 ? `${(b.delayMs / 1000).toFixed(1)} s` : `${Math.round(b.delayMs)} ms`;
    return `Connection lost. Reconnecting, attempt ${b.attempt} (after ${wait})...`;
  }
  if (b.kind === 'back') {
    return b.resumed
      ? 'Back online. The call went on where it was.'
      : 'Back online as a new session. The others saw you leave and come back.';
  }
  return null;
}

/** How long the "back online" line stays. */
export const BACK_MS = 4000;

export interface EndScreen {
  title: string;
  detail: string;
  /** A Rejoin button can work. */
  rejoin: boolean;
  /** Point to the network test. */
  networkTest: boolean;
}

/** The end screen for a `disconnected` reason. Reasons may grow in later versions, so there is a default. */
export function endScreen(reason: DisconnectReason | string): EndScreen {
  switch (reason) {
    case 'client_initiated':
      return { title: 'You left the call', detail: '', rejoin: true, networkTest: false };
    case 'reconnect_failed':
      return { title: 'The connection could not be restored', detail: 'Reconnecting kept failing. Check your network, then join again.', rejoin: true, networkTest: true };
    case 'unauthorized':
      return { title: 'Your access to this call has ended', detail: 'The server refused the token. Sign in again and rejoin.', rejoin: true, networkTest: false };
    case 'kicked':
      return { title: 'You were removed from the call', detail: '', rejoin: false, networkTest: false };
    case 'room_closed':
      return { title: 'The call has ended', detail: 'The room was closed.', rejoin: false, networkTest: false };
    case 'replaced':
      return { title: 'You joined from somewhere else', detail: 'This window was disconnected.', rejoin: false, networkTest: false };
    case 'forbidden':
      return { title: 'You cannot be in this call', detail: '', rejoin: false, networkTest: false };
    case 'region_at_capacity':
      return { title: 'The service is busy', detail: 'Try again in a minute.', rejoin: true, networkTest: false };
    default:
      return { title: 'The call ended', detail: `Reason: ${reason}.`, rejoin: true, networkTest: false };
  }
}

/** One line of the event log. */
export interface LogLine {
  at: number;
  text: string;
}
export const LOG_KEEP = 50;
export function addLine(log: readonly LogLine[], text: string, at = Date.now()): LogLine[] {
  return [{ at, text }, ...log].slice(0, LOG_KEEP);
}
