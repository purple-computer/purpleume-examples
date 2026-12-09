// The stage in this process's memory: who raised a hand, who is on stage, and
// the per-viewer request counters. It is lost on restart and not shared
// between processes, so run one instance (see the README).
import { randomUUID } from 'node:crypto';

/** A raised hand whose page has not asked for this long is dropped: they closed the page. */
export const HAND_TTL_SECONDS = 20;
/** How many viewers can be on stage at once, besides the host. */
export const STAGE_MAX = 3;
/** How long a viewer is remembered after their page last asked. */
export const VIEWER_TTL_SECONDS = 24 * 3600;
/** How many raised hands the host sees at most. */
export const HANDS_MAX = 50;

/**
 * A new identity for one turn on stage. A new one each turn, so that a token
 * from an earlier turn cannot bring the viewer back on stage.
 */
export function newStageIdentity(id) {
  return `${id}.stage-${randomUUID().slice(0, 8)}`;
}

/**
 * @typedef {'audience' | 'raised' | 'stage'} ViewerState
 * @typedef {{ id: string, name: string, state: ViewerState, stageIdentity: string, raisedAt: number, seen: number }} Viewer
 */

export class StageStore {
  /** @type {Map<string, Viewer>} */
  #viewers = new Map();
  /** @type {Map<string, { count: number, until: number }>} */
  #counters = new Map();
  #lastSweep = 0;

  /** @param {() => number} [now] */
  constructor(now = Date.now) {
    this.now = now;
  }

  /**
   * The viewer as stored, or a new one in the audience. Also notes that their
   * page is still open, and sets the name when one is given.
   * @param {string} id
   * @param {string} [name]
   * @returns {Viewer}
   */
  touch(id, name) {
    const now = this.now();
    this.#sweep(now);
    const v = this.#viewers.get(id) ?? { id, name: '', state: 'audience', stageIdentity: '', raisedAt: 0, seen: now };
    v.seen = now;
    if (name !== undefined) v.name = name;
    this.#viewers.set(id, v);
    return { ...v };
  }

  /** Raises or lowers the hand. A viewer on stage stays on stage. */
  setHand(id, raised) {
    this.touch(id);
    const v = this.#viewers.get(id);
    if (v.state !== 'stage') {
      v.state = raised ? 'raised' : 'audience';
      v.raisedAt = raised ? v.raisedAt || this.now() : 0;
    }
    return { ...v };
  }

  /** Raised hands of open pages, oldest first, and the viewers on stage. */
  list() {
    const now = this.now();
    const all = [...this.#viewers.values()];
    const hands = all
      .filter((v) => v.state === 'raised' && this.#fresh(v, now))
      .sort((a, b) => a.raisedAt - b.raisedAt)
      .slice(0, HANDS_MAX);
    const stage = all.filter((v) => v.state === 'stage');
    return { hands: hands.map((v) => ({ ...v })), stage: stage.map((v) => ({ ...v })) };
  }

  /**
   * Moves a viewer whose hand is up to the stage, with `identity` as their
   * stage identity. Refused when the hand is not up (any more) or the stage is full.
   * @returns {{ status: 'ok', identity: string } | { status: 'not_raised' } | { status: 'full' }}
   */
  bring(id, identity) {
    const v = this.#viewers.get(id);
    if (!v || v.state !== 'raised' || !this.#fresh(v, this.now())) return { status: 'not_raised' };
    const onStage = [...this.#viewers.values()].filter((o) => o.state === 'stage').length;
    if (onStage >= STAGE_MAX) return { status: 'full' };
    v.state = 'stage';
    v.stageIdentity = identity;
    v.raisedAt = 0;
    return { status: 'ok', identity };
  }

  /** Back to the audience. Returns the stage identity they had, or null if they were not on stage. */
  sendBack(id) {
    const v = this.#viewers.get(id);
    if (!v || v.state !== 'stage') return null;
    const identity = v.stageIdentity;
    v.state = 'audience';
    v.stageIdentity = '';
    return identity;
  }

  /** Counts one request for `key` in a fixed window. False when it is over the limit. */
  hit(key, limit, windowSeconds) {
    const now = this.now();
    const c = this.#counters.get(key);
    if (!c || c.until <= now) {
      this.#counters.set(key, { count: 1, until: now + windowSeconds * 1000 });
      return true;
    }
    c.count++;
    return c.count <= limit;
  }

  #fresh(v, now) {
    return now - v.seen <= HAND_TTL_SECONDS * 1000;
  }

  /** Forgets what has expired, once a minute, so that memory does not grow. */
  #sweep(now) {
    if (now - this.#lastSweep < 60_000) return;
    this.#lastSweep = now;
    for (const [k, c] of this.#counters) if (c.until <= now) this.#counters.delete(k);
    for (const [k, v] of this.#viewers) if (now - v.seen > VIEWER_TTL_SECONDS * 1000) this.#viewers.delete(k);
  }
}
