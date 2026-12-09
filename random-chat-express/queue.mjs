// The waiting line, the current calls and the bans, in this process's memory.
// One Node process holds all of it, so run one instance (see the README).
import { randomUUID } from 'node:crypto';

/** Two people who were paired are not paired again for this long. */
export const RECENT_MS = 5 * 60_000;
/** How long a call is remembered, so that it can still be reported. */
export const CALL_MS = 2 * 3_600_000;
/** How long someone who was reported or flagged stays out of matching. */
export const BAN_MS = 24 * 3_600_000;

/**
 * @typedef {{ status: 'matched', room: string, peer: string } | { status: 'waiting' } | { status: 'banned' }} MatchResult
 * @typedef {{ room: string, peer: string, peerIp: string, ip: string, active: boolean, until: number }} Call
 */

export class MatchQueue {
  /** @param {{ now?: () => number, newRoom?: () => string }} [options] */
  constructor(options = {}) {
    this.now = options.now ?? Date.now;
    this.newRoom = options.newRoom ?? (() => `rc-${randomUUID()}`);
    /** @type {Map<string, { ip: string, resolve: (r: MatchResult) => void, timer: NodeJS.Timeout }>} */
    this.waiting = new Map(); // in arrival order
    /** @type {Map<string, Call>} */
    this.calls = new Map();
    /** @type {Map<string, number>} "a b" -> until */
    this.recent = new Map();
    /** @type {Map<string, number>} "id:..." or "ip:..." -> until */
    this.bans = new Map();
  }

  /**
   * Pairs `id` with someone already waiting, or holds the request open for up
   * to `holdMs`. Resolves with the match, `waiting` when the time is up (the
   * page asks again), or `banned`. `signal` aborts the wait when the client
   * goes away.
   * @param {string} id
   * @param {string} ip
   * @param {number} holdMs
   * @param {AbortSignal} [signal]
   * @returns {Promise<MatchResult>}
   */
  match(id, ip, holdMs, signal) {
    const now = this.now();
    if (this.isBanned(id, ip, now)) return Promise.resolve({ status: 'banned' });

    // A second request from the same visitor (another tab) replaces the first.
    this.cancel(id);

    for (const [other, entry] of this.waiting) {
      if (this.wereRecent(id, other, now) || this.isBanned(other, entry.ip, now)) continue;
      const room = this.newRoom();
      clearTimeout(entry.timer);
      this.waiting.delete(other);
      const until = now + CALL_MS;
      this.calls.set(id, { room, peer: other, peerIp: entry.ip, ip, active: true, until });
      this.calls.set(other, { room, peer: id, peerIp: ip, ip: entry.ip, active: true, until });
      this.recent.set(`${id} ${other}`, now + RECENT_MS);
      this.recent.set(`${other} ${id}`, now + RECENT_MS);
      entry.resolve({ status: 'matched', room, peer: id });
      return Promise.resolve({ status: 'matched', room, peer: other });
    }

    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.waiting.delete(id);
        resolve({ status: 'waiting' });
      }, holdMs);
      this.waiting.set(id, { ip, resolve, timer });
      signal?.addEventListener('abort', () => {
        // The browser closed the request: they are not waiting any more.
        if (this.waiting.get(id)?.resolve === resolve) this.cancel(id);
      });
    });
  }

  /** Takes `id` out of the line, answering its open request with `waiting`. */
  cancel(id) {
    const entry = this.waiting.get(id);
    if (!entry) return;
    clearTimeout(entry.timer);
    this.waiting.delete(id);
    entry.resolve({ status: 'waiting' });
  }

  /** Out of the line and out of the current call (Next, Stop, page closed). */
  leave(id) {
    this.cancel(id);
    const call = this.calls.get(id);
    if (call) call.active = false;
  }

  /** The call `id` was last paired into, for a while after it ends, or null. */
  call(id) {
    const call = this.calls.get(id);
    if (!call || call.until <= this.now()) return null;
    return call;
  }

  /** Keeps an identity, and an IP address when known, out of matching. */
  ban(id, ip, ms = BAN_MS) {
    const until = this.now() + ms;
    this.bans.set(`id:${id}`, until);
    if (ip) this.bans.set(`ip:${ip}`, until);
    this.cancel(id);
    const call = this.calls.get(id);
    if (call) call.active = false;
  }

  isBanned(id, ip, now = this.now()) {
    return (this.bans.get(`id:${id}`) ?? 0) > now || (!!ip && (this.bans.get(`ip:${ip}`) ?? 0) > now);
  }

  wereRecent(a, b, now = this.now()) {
    return (this.recent.get(`${a} ${b}`) ?? 0) > now;
  }

  /** Forgets what has expired, so that memory does not grow. */
  sweep(now = this.now()) {
    for (const map of [this.recent, this.bans]) for (const [k, until] of map) if (until <= now) map.delete(k);
    for (const [k, call] of this.calls) if (call.until <= now) this.calls.delete(k);
  }
}
