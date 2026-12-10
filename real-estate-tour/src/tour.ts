// What the tour screen shows, apart from the video: the room labels, the
// signal banner and who attended. Nothing from React Native here, so the
// tests run it in Node.

/** The labels the agent taps; each is sent to the buyers as a message. */
export const LABELS = ['Entrance', 'Living room', 'Kitchen', 'Bedroom', 'Bathroom', 'Balcony', 'View'] as const;

export type Quality = 'excellent' | 'good' | 'poor' | 'lost';

/**
 * The banner over the agent's camera, or undefined when the signal is fine.
 * A reconnect in a lift or a basement is expected on a walk-through: the SDK
 * recovers by itself, so the banner says to keep going.
 */
export function signalBanner(quality: Quality, reconnecting: boolean): string | undefined {
  if (reconnecting) return 'Signal lost. Reconnecting: keep walking towards a window.';
  if (quality === 'lost' || quality === 'poor') return 'Weak signal: buyers may see a smaller picture.';
  return undefined;
}

export type Visit = { identity: string; name: string; seconds: number };

/** Who watched and for how long, from participantJoined and participantLeft. */
export class Attendance {
  private open = new Map<string, { name: string; since: number }>();
  private total = new Map<string, Visit>();

  joined(identity: string, name: string, at: number): void {
    if (!this.open.has(identity)) this.open.set(identity, { name, since: at });
  }

  left(identity: string, at: number): void {
    const o = this.open.get(identity);
    if (!o) return;
    this.open.delete(identity);
    const v = this.total.get(identity) ?? { identity, name: o.name, seconds: 0 };
    v.seconds += Math.max(0, Math.round((at - o.since) / 1000));
    this.total.set(identity, v);
  }

  /** Everyone who came, with time still running for those who are there. */
  summary(now: number): Visit[] {
    for (const id of [...this.open.keys()]) {
      const o = this.open.get(id)!;
      this.left(id, now);
      this.open.set(id, { name: o.name, since: now });
    }
    return [...this.total.values()].sort((a, b) => b.seconds - a.seconds);
  }
}

/** 75 -> "1 min 15 s". */
export function duration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return m ? `${m} min ${s} s` : `${s} s`;
}
