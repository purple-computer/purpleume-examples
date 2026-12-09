// The reactions this page offers, the checks on what arrives, and the
// short-lived list the overlay draws.
//
// No SDK import: useReactions feeds it the `message` events of the room, and
// the tests feed it plain objects. A reaction is JSON on the topic
// "reactions": {"r": "clap"}. Only the codes below are accepted, and the emoji
// comes from this table, never from the message.

export const TOPIC = 'reactions';

export interface Reaction {
  readonly code: string;
  readonly label: string;
  readonly emoji: string;
}

export const REACTIONS: readonly Reaction[] = [
  { code: 'thumbs', label: 'Thumbs up', emoji: '\u{1F44D}' },
  { code: 'clap', label: 'Clap', emoji: '\u{1F44F}' },
  { code: 'heart', label: 'Heart', emoji: '\u{2764}\u{FE0F}' },
  { code: 'laugh', label: 'Laugh', emoji: '\u{1F602}' },
  { code: 'wow', label: 'Wow', emoji: '\u{1F62E}' },
  { code: 'party', label: 'Party', emoji: '\u{1F389}' },
];

const byCode = new Map(REACTIONS.map((r) => [r.code, r]));

/** The payload to send for a reaction. */
export function encodeReaction(code: string): string {
  if (!byCode.has(code)) throw new Error(`unknown reaction ${code}`);
  return JSON.stringify({ r: code });
}

/** The reaction in a payload, or null when it is not one of ours. */
export function parseReaction(payload: unknown): Reaction | null {
  if (typeof payload !== 'string' || payload.length > 64) return null;
  try {
    const m = JSON.parse(payload);
    return (m && typeof m.r === 'string' && byCode.get(m.r)) || null;
  } catch {
    return null;
  }
}

// One reaction per sender in this many milliseconds. Senders hold back by
// themselves; receivers check again, so a modified page cannot fill the screen.
export const COOLDOWN_MS = 600;
/** How long an emoji floats; matches the CSS animation. */
export const FLOAT_MS = 2500;
/** The most emoji on screen at once; the oldest go first. */
export const MAX_FLOATING = 40;
/** The window of the counts. */
export const COUNT_MS = 60_000;

export class Cooldown {
  #last = new Map<string, number>();

  constructor(readonly ms = COOLDOWN_MS) {}

  /** True when `who` may react now, and counts it. */
  allow(who: string, now = Date.now()): boolean {
    const last = this.#last.get(who);
    if (last !== undefined && now - last < this.ms) return false;
    this.#last.set(who, now);
    if (this.#last.size > 500) for (const [k, t] of this.#last) if (now - t >= this.ms) this.#last.delete(k);
    return true;
  }
}

/** One emoji on screen: whose tile, which reaction, and when it goes. */
export interface Floating {
  readonly id: number;
  readonly identity: string;
  readonly reaction: Reaction;
  readonly at: number;
}

/** The list with one more emoji, never longer than MAX_FLOATING. */
export function addFloating(list: readonly Floating[], item: Floating): readonly Floating[] {
  return [...list, item].slice(-MAX_FLOATING);
}

/** The list without the emoji that have floated for FLOAT_MS; the same array when none has. */
export function dropExpired(list: readonly Floating[], now: number): readonly Floating[] {
  return list.some((f) => now - f.at >= FLOAT_MS) ? list.filter((f) => now - f.at < FLOAT_MS) : list;
}

/** How many of each reaction in the last minute, in the order of REACTIONS. */
export function countRecent(log: readonly { code: string; at: number }[], now: number): { reaction: Reaction; count: number }[] {
  const counts = new Map<string, number>();
  for (const e of log) if (now - e.at < COUNT_MS) counts.set(e.code, (counts.get(e.code) ?? 0) + 1);
  return REACTIONS.filter((r) => counts.has(r.code)).map((reaction) => ({ reaction, count: counts.get(reaction.code)! }));
}
