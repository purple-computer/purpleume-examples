// What the app says while the SDK reconnects, when the call is back, and when
// it is over. Plain functions without React Native, so the tests run them in
// Node.
import type { DisconnectReason, PurpleumeError } from '@purpleume/react-native';

/** How long after the app comes back to the foreground a drop is put down to the background. */
export const BACKGROUND_WINDOW_MS = 15_000;

/**
 * Remembers when the app went to the background and came back (AppState), so
 * a reconnect right after can be explained: the phone paused the app, the
 * network did not fail.
 */
export class AppStateLog {
  private awaySince: number | undefined;
  private backAt: number | undefined;

  /** AppState changed. `background` and `inactive` count as away. */
  change(state: string, now: number): void {
    if (state === 'active') {
      if (this.awaySince !== undefined) this.backAt = now;
      this.awaySince = undefined;
    } else if (this.awaySince === undefined) {
      this.awaySince = now;
    }
  }

  /** True while the app is away, or for a short while after it came back. */
  explainsDrop(now: number): boolean {
    if (this.awaySince !== undefined) return true;
    return this.backAt !== undefined && now - this.backAt <= BACKGROUND_WINDOW_MS;
  }
}

/** The banner for one reconnect attempt. `reconnecting` fires once per attempt. */
export function reconnectingText(attempt: number, delayMs: number, afterBackground: boolean): string {
  const why = afterBackground ? 'The app was in the background.' : 'Connection lost.';
  return `${why} Reconnecting, attempt ${attempt} (after ${delayMs} ms)...`;
}

/**
 * The line when the call is back. `resumed`: the same session, nobody saw a
 * thing. Otherwise the SDK joined again as a new session and published your
 * camera and microphone again; the others saw you leave and come back.
 */
export function reconnectedText(resumed: boolean): string {
  return resumed
    ? 'Back in the call. The others did not notice.'
    : 'Back in the call as a new session. Your camera and microphone were published again.';
}

/** The end screen: what to tell the person, and whether Rejoin makes sense. */
export type EndScreen = {
  title: string;
  body: string;
  canRejoin: boolean;
  /** Offer the network test: the connection itself is the likely cause. */
  networkTest?: boolean;
};

export function endScreenFor(reason: DisconnectReason, error?: Pick<PurpleumeError, 'reason'>): EndScreen {
  if (error?.reason === 'spending_limit') {
    return { title: 'The call ended', body: 'The account reached its monthly spending limit.', canRejoin: false };
  }
  switch (reason) {
    case 'client_initiated':
      return { title: 'You left the call', body: '', canRejoin: true };
    case 'reconnect_failed':
      return {
        title: 'Could not get back into the call',
        body: 'The connection did not come back in time. Check the network, then rejoin.',
        canRejoin: true,
        networkTest: true,
      };
    case 'unauthorized':
      return { title: 'Your access expired', body: 'Sign in again to rejoin the call.', canRejoin: false };
    case 'kicked':
      return { title: 'You were removed from the call', body: '', canRejoin: false };
    case 'room_closed':
      return { title: 'The call was closed', body: '', canRejoin: false };
    case 'replaced':
      return { title: 'You joined from another device', body: 'This device left the call.', canRejoin: false };
    case 'region_at_capacity':
    case 'rate_limited':
      return { title: 'The service is busy', body: 'Wait a moment, then rejoin.', canRejoin: true };
    default:
      return { title: 'The call ended', body: `Reason: ${reason}.`, canRejoin: true };
  }
}
