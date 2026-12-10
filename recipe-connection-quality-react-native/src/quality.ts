// The connection quality logic, apart from the views so it can be tested:
// bars and words for each quality, the watch on your own quality that
// suggests turning the camera off, and the notice when the phone changes
// network.

export type Quality = 'excellent' | 'good' | 'poor' | 'lost';

/** Signal bars out of three. `lost` means no media is flowing. */
export const barsFor = (q: Quality): number => ({ excellent: 3, good: 2, poor: 1, lost: 0 })[q];

export const isWeak = (q: Quality) => q === 'poor' || q === 'lost';

/**
 * What the bars mean. Someone else's weak bars say the problem is on their
 * side; your own name the usual causes.
 */
export function describeQuality(q: Quality, isYou: boolean): string {
  if (q === 'excellent' || q === 'good') return isYou ? 'Your connection is fine' : 'Their connection is fine';
  if (q === 'poor') return isYou ? 'Your connection is weak: weak Wi-Fi, a busy upload or a VPN' : 'Their connection is weak, not yours';
  return isYou ? 'No media is getting through from you' : 'No media is getting through from them';
}

/**
 * Watches your own quality and says, once per weak spell, when it has been
 * `poor` or `lost` for `afterMs`. Quality events arrive only on a change, so
 * call `check` from a timer as well.
 */
export class PoorWatch {
  private since: number | undefined;
  private told = false;

  constructor(private readonly afterMs = 20_000) {}

  /** Record a new quality. True when the suggestion should show now. */
  update(q: Quality, now: number): boolean {
    if (!isWeak(q)) {
      this.since = undefined;
      this.told = false;
      return false;
    }
    this.since ??= now;
    return this.check(now);
  }

  /** True once, when the weak spell has lasted `afterMs`. */
  check(now: number): boolean {
    if (this.since === undefined || this.told || now - this.since < this.afterMs) return false;
    this.told = true;
    return true;
  }
}

/** The part of NetInfo's state this app reads. */
export interface Network {
  type: string;
  isConnected: boolean | null;
}

const kind = (n: Network) => (n.isConnected === false || n.type === 'none' ? 'none' : n.type === 'wifi' ? 'wifi' : n.type === 'cellular' ? 'cellular' : 'other');

/**
 * A line when the phone moves between networks. WebRTC moves the call by
 * itself (ICE restart); the SDK's reconnecting overlay covers a longer gap.
 */
export function networkNotice(before: Network | undefined, now: Network): string | undefined {
  if (!before) return undefined;
  const [a, b] = [kind(before), kind(now)];
  if (a === b) return undefined;
  if (b === 'none') return 'No network. The call comes back when the phone is online again.';
  if (a === 'wifi' && b === 'cellular') return 'Moved from Wi-Fi to mobile data. Video may use more of your data plan.';
  if (a === 'cellular' && b === 'wifi') return 'Back on Wi-Fi.';
  if (a === 'none') return 'Online again.';
  return undefined;
}
