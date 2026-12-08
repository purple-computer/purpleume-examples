// The reactions this page offers, and the checks on what arrives.
//
// No SDK import: index.html feeds it the `message` events of the room, and the
// tests feed it plain objects. A reaction is JSON on the topic "reactions":
// {"r": "clap"}. Only the codes below are accepted, and the emoji comes from
// this table, never from the message.

export const TOPIC = 'reactions';

export const REACTIONS = [
  { code: 'thumbs', key: '1', label: 'Thumbs up', emoji: '\u{1F44D}' },
  { code: 'clap', key: '2', label: 'Clap', emoji: '\u{1F44F}' },
  { code: 'heart', key: '3', label: 'Heart', emoji: '\u{2764}\u{FE0F}' },
  { code: 'laugh', key: '4', label: 'Laugh', emoji: '\u{1F602}' },
  { code: 'wow', key: '5', label: 'Wow', emoji: '\u{1F62E}' },
  { code: 'party', key: '6', label: 'Party', emoji: '\u{1F389}' },
];

const byCode = new Map(REACTIONS.map((r) => [r.code, r]));
const byKey = new Map(REACTIONS.map((r) => [r.key, r]));

/** The payload to send for a reaction. */
export function encodeReaction(code) {
  if (!byCode.has(code)) throw new Error(`unknown reaction ${code}`);
  return JSON.stringify({ r: code });
}

/** The reaction in a payload, or null when it is not one of ours. */
export function parseReaction(payload) {
  if (typeof payload !== 'string' || payload.length > 64) return null;
  try {
    const m = JSON.parse(payload);
    return (m && typeof m.r === 'string' && byCode.get(m.r)) || null;
  } catch {
    return null;
  }
}

/** The reaction of a key press, or null. */
export function reactionForKey(key) {
  return byKey.get(key) ?? null;
}

// One reaction per sender in this many milliseconds. Senders hold back by
// themselves; receivers check again, so a modified page cannot fill the screen.
export const COOLDOWN_MS = 600;

export class Cooldown {
  #last = new Map();

  constructor(ms = COOLDOWN_MS) {
    this.ms = ms;
  }

  /** True when `who` may react now, and counts it. */
  allow(who, now = Date.now()) {
    const last = this.#last.get(who);
    if (last !== undefined && now - last < this.ms) return false;
    this.#last.set(who, now);
    if (this.#last.size > 500) for (const [k, t] of this.#last) if (now - t >= this.ms) this.#last.delete(k);
    return true;
  }

  forget(who) {
    this.#last.delete(who);
  }
}
