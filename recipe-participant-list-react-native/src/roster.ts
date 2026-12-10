// The participant list as plain data: one row per participant, you first and
// everyone else in the order they came, and a line for each person who leaves.
// No React Native here, so the tests run it in Node.
import type { ConnectionQuality, Participant, TrackSource } from '@purpleume/react-native';

/** A microphone or camera: not published, published but muted, or on. */
export type DeviceState = 'off' | 'muted' | 'on';

/** One row of the list. */
export type Member = {
  identity: string;
  name: string;
  isYou: boolean;
  mic: DeviceState;
  camera: DeviceState;
  quality: ConnectionQuality;
};

type ParticipantLike = Pick<Participant, 'identity' | 'name' | 'isLocal' | 'connectionQuality'> & {
  getPublication(source: TrackSource): { muted: boolean } | undefined;
};

function device(p: ParticipantLike, source: TrackSource): DeviceState {
  const pub = p.getPublication(source);
  return !pub ? 'off' : pub.muted ? 'muted' : 'on';
}

/** The row for a participant, read from the room's state. */
export function memberOf(p: ParticipantLike): Member {
  return {
    identity: p.identity,
    name: p.name ?? p.identity,
    isYou: p.isLocal,
    mic: device(p, 'microphone'),
    camera: device(p, 'camera'),
    quality: p.connectionQuality,
  };
}

/** Two rows with the same content: React.memo skips re-rendering it. */
export function sameMember(a: Member, b: Member): boolean {
  return (
    a.identity === b.identity &&
    a.name === b.name &&
    a.isYou === b.isYou &&
    a.mic === b.mic &&
    a.camera === b.camera &&
    a.quality === b.quality
  );
}

/**
 * The list in display order: you first, everyone else by arrival. A row that
 * did not change keeps the same object, so its memoized row does not re-render.
 */
export class Roster {
  private seq = new Map<string, number>();
  private next = 0;
  private rows: Member[] = [];

  get members(): readonly Member[] {
    return this.rows;
  }

  /** Brings the list in line with the room. Returns the members who are gone. */
  sync(members: Iterable<Member>): Member[] {
    const old = new Map(this.rows.map((m) => [m.identity, m]));
    const fresh: Member[] = [];
    for (const m of members) {
      if (!this.seq.has(m.identity)) this.seq.set(m.identity, this.next++);
      const before = old.get(m.identity);
      fresh.push(before && sameMember(before, m) ? before : m);
      old.delete(m.identity);
    }
    for (const id of old.keys()) this.seq.delete(id);
    fresh.sort((a, b) => (a.isYou !== b.isYou ? (a.isYou ? -1 : 1) : this.seq.get(a.identity)! - this.seq.get(b.identity)!));
    this.rows = fresh;
    return [...old.values()];
  }
}

/**
 * The line for someone who left, from participantLeft's reason. `reconnect`
 * comes from the SDK: it found them gone after this phone reconnected.
 * Reasons a newer server adds read like `left`.
 */
export function leftLine(name: string, reason: string | undefined): string {
  switch (reason) {
    case 'kicked':
      return `${name} was removed from the call`;
    case 'banned':
      return `${name} was removed and banned`;
    case 'moderation':
      return `${name} was removed by moderation`;
    case 'timeout':
      return `${name} lost their connection`;
    case 'replaced':
      return `${name} joined again from another device`;
    case 'reconnect':
      return `${name} left while you were away`;
    default:
      return `${name} left`;
  }
}

/** "Mic on · camera muted" for a row, also its accessibility label. */
export function deviceText(m: Pick<Member, 'mic' | 'camera'>): string {
  return `mic ${m.mic} · camera ${m.camera}`;
}
