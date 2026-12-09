// Where the waiting queue, the current calls, bans and rate-limit counters
// live. Two implementations: memory (one process: `npm start` or `npm run dev`)
// and Upstash Redis (Vercel, where every request may run in a new instance).
import { randomUUID } from 'node:crypto';

/**
 * @typedef {{ status: 'waiting' } | { status: 'matched', room: string, peer: string } | { status: 'banned' }} MatchResult
 * @typedef {{ room: string, peer: string, peerIp: string, ip: string }} Call
 *   The call a user is in, as the server set it up. peerIp and ip are '' when unknown.
 * @typedef {object} Store
 * @property {(id: string, ip: string) => Promise<MatchResult>} match
 *   Pairs the user with someone waiting, or puts them in the queue. Called
 *   again and again while waiting (each call also says the user is still
 *   there). Two people who just talked are not paired again for a while.
 * @property {(id: string) => Promise<void>} leave Out of the queue and out of their match.
 * @property {(id: string) => Promise<Call | null>} call The call the user was last matched into, for a while after it ends.
 * @property {(id: string, ip: string, seconds: number) => Promise<void>} ban Keeps an identity, and an IP address when known, out of matching.
 * @property {(key: string, limit: number, windowSeconds: number) => Promise<boolean>} hit
 *   Counts one request for `key` in a fixed window; false when over the limit.
 * @property {(eventId: string) => Promise<boolean>} firstTime
 *   True the first time a webhook event id is seen, false for a repeated delivery.
 */

/** A waiting user who has not asked for 15 seconds has left. */
export const WAITING_TTL_SECONDS = 15;
/** Two people who were paired are not paired again for this long. */
export const RECENT_SECONDS = 300;
/** How long a call is remembered, so that it can still be reported. */
export const CALL_SECONDS = 2 * 3600;
/** How many people in the queue are looked at for one match. */
export const SCAN = 50;
/** How long a webhook event id is remembered. */
export const EVENT_SECONDS = 24 * 3600;

export function newRoomName() {
  return `random-${randomUUID()}`;
}

/**
 * The store in this process's memory. It is lost on restart and not shared
 * between processes, so it suits one server process only.
 * @implements {Store}
 */
export class MemoryStore {
  /** @type {string[]} */ #queue = [];
  /** @type {Map<string, { ip: string, seen: number, state: 'waiting' | 'matched', room?: string, peer?: string }>} */ #tickets = new Map();
  /** @type {Map<string, Call & { until: number }>} */ #calls = new Map();
  /** @type {Map<string, Map<string, number>>} */ #recent = new Map();
  /** @type {Map<string, number>} */ #bans = new Map();
  /** @type {Map<string, { count: number, until: number }>} */ #counters = new Map();
  /** @type {Map<string, number>} */ #events = new Map();
  #lastSweep = 0;
  #now;

  constructor(now = Date.now) {
    this.#now = now;
  }

  /** @param {string} id @param {string} ip @returns {Promise<MatchResult>} */
  async match(id, ip) {
    const now = this.#now();
    this.#sweep(now);
    if (this.#banned(`id:${id}`, now) || (ip && this.#banned(`ip:${ip}`, now))) return { status: 'banned' };

    // Like a key with an expiry in Redis: a match nobody asked about for a while is gone.
    const own = this.#tickets.get(id);
    if (own && now - own.seen > WAITING_TTL_SECONDS * 1000) this.#tickets.delete(id);
    if (own?.state === 'matched' && own.room && own.peer && this.#tickets.has(id)) {
      own.seen = now;
      return { status: 'matched', room: own.room, peer: own.peer };
    }

    this.#queue = this.#queue.filter((other) => this.#alive(other, now));
    for (const other of this.#queue.slice(0, SCAN)) {
      if (other === id || this.#wereRecent(id, other, now)) continue;
      const theirs = /** @type {{ ip: string, seen: number }} */ (this.#tickets.get(other));
      const room = newRoomName();
      this.#queue = this.#queue.filter((q) => q !== id && q !== other);
      this.#tickets.set(other, { state: 'matched', room, peer: id, ip: theirs.ip, seen: theirs.seen });
      this.#tickets.set(id, { state: 'matched', room, peer: other, ip, seen: now });
      const until = now + CALL_SECONDS * 1000;
      this.#calls.set(id, { room, peer: other, peerIp: theirs.ip, ip, until });
      this.#calls.set(other, { room, peer: id, peerIp: ip, ip: theirs.ip, until });
      this.#remember(id, other, now);
      this.#remember(other, id, now);
      return { status: 'matched', room, peer: other };
    }

    if (!this.#queue.includes(id)) this.#queue.push(id);
    this.#tickets.set(id, { state: 'waiting', ip, seen: now });
    return { status: 'waiting' };
  }

  /** @param {string} id */
  async leave(id) {
    this.#queue = this.#queue.filter((q) => q !== id);
    this.#tickets.delete(id);
  }

  /** @param {string} id @returns {Promise<Call | null>} */
  async call(id) {
    const c = this.#calls.get(id);
    if (!c || c.until <= this.#now()) return null;
    return { room: c.room, peer: c.peer, peerIp: c.peerIp, ip: c.ip };
  }

  /** @param {string} id @param {string} ip @param {number} seconds */
  async ban(id, ip, seconds) {
    const until = this.#now() + seconds * 1000;
    this.#bans.set(`id:${id}`, until);
    if (ip) this.#bans.set(`ip:${ip}`, until);
  }

  /** @param {string} key @param {number} limit @param {number} windowSeconds */
  async hit(key, limit, windowSeconds) {
    const now = this.#now();
    const c = this.#counters.get(key);
    if (!c || c.until <= now) {
      this.#counters.set(key, { count: 1, until: now + windowSeconds * 1000 });
      return true;
    }
    c.count++;
    return c.count <= limit;
  }

  /** @param {string} eventId */
  async firstTime(eventId) {
    const now = this.#now();
    const until = this.#events.get(eventId);
    if (until !== undefined && until > now) return false;
    this.#events.set(eventId, now + EVENT_SECONDS * 1000);
    return true;
  }

  /** Forgets what has expired, once a minute, so that memory does not grow. @param {number} now */
  #sweep(now) {
    if (now - this.#lastSweep < 60_000) return;
    this.#lastSweep = now;
    for (const [k, v] of this.#counters) if (v.until <= now) this.#counters.delete(k);
    for (const [k, v] of this.#bans) if (v <= now) this.#bans.delete(k);
    for (const [k, v] of this.#calls) if (v.until <= now) this.#calls.delete(k);
    for (const [k, v] of this.#events) if (v <= now) this.#events.delete(k);
    for (const [k, m] of this.#recent) {
      for (const [o, until] of m) if (until <= now) m.delete(o);
      if (m.size === 0) this.#recent.delete(k);
    }
    for (const [k, t] of this.#tickets) {
      if (now - t.seen > Math.max(WAITING_TTL_SECONDS, 60) * 1000) this.#tickets.delete(k);
    }
  }

  /** @param {string} id @param {number} now */
  #alive(id, now) {
    const t = this.#tickets.get(id);
    if (t?.state === 'waiting' && now - t.seen <= WAITING_TTL_SECONDS * 1000) return true;
    if (t?.state === 'waiting') this.#tickets.delete(id);
    return false;
  }

  /** @param {string} key @param {number} now */
  #banned(key, now) {
    const until = this.#bans.get(key);
    return until !== undefined && until > now;
  }

  /** @param {string} id @param {string} other @param {number} now */
  #remember(id, other, now) {
    const m = this.#recent.get(id) ?? new Map();
    m.set(other, now + RECENT_SECONDS * 1000);
    this.#recent.set(id, m);
  }

  /** @param {string} a @param {string} b @param {number} now */
  #wereRecent(a, b, now) {
    const until = this.#recent.get(a)?.get(b);
    return until !== undefined && until > now;
  }
}

// Keys, all under "rc:":
//   rc:q          list of waiting user ids, oldest first
//   rc:t:<id>     hash: state (waiting | matched), ip, room, peer; expires while not asked for
//   rc:c:<id>     hash: the user's last call (room, peer, peerIp, ip)
//   rc:r:<id>     set: people this user was paired with recently
//   rc:b:<key>    a ban, "id:<id>" or "ip:<address>"
//   rc:h:<key>    a rate-limit counter
//   rc:e:<id>     a webhook event id already handled
//
// One script does the whole match, so two people who ask at the same moment
// can never both take the same waiting person. Redis runs a script without
// interleaving other commands.
const MATCH = `
local id, ip, room = ARGV[1], ARGV[2], ARGV[3]
local ttl, recent, calls, scan = tonumber(ARGV[4]), tonumber(ARGV[5]), tonumber(ARGV[6]), tonumber(ARGV[7])
if redis.call('EXISTS', 'rc:b:id:' .. id) == 1 then return {'banned'} end
if ip ~= '' and redis.call('EXISTS', 'rc:b:ip:' .. ip) == 1 then return {'banned'} end
local t = 'rc:t:' .. id
if redis.call('HGET', t, 'state') == 'matched' then
  redis.call('EXPIRE', t, ttl)
  return {'matched', redis.call('HGET', t, 'room'), redis.call('HGET', t, 'peer')}
end
for _, other in ipairs(redis.call('LRANGE', 'rc:q', 0, scan - 1)) do
  if other ~= id then
    local o = 'rc:t:' .. other
    if redis.call('HGET', o, 'state') ~= 'waiting' then
      redis.call('LREM', 'rc:q', 0, other)
    elseif redis.call('SISMEMBER', 'rc:r:' .. id, other) == 0 and redis.call('SISMEMBER', 'rc:r:' .. other, id) == 0 then
      local oip = redis.call('HGET', o, 'ip') or ''
      redis.call('LREM', 'rc:q', 0, other)
      redis.call('LREM', 'rc:q', 0, id)
      redis.call('HSET', o, 'state', 'matched', 'room', room, 'peer', id)
      redis.call('EXPIRE', o, ttl)
      redis.call('DEL', t)
      redis.call('HSET', t, 'state', 'matched', 'room', room, 'peer', other, 'ip', ip)
      redis.call('EXPIRE', t, ttl)
      redis.call('DEL', 'rc:c:' .. id, 'rc:c:' .. other)
      redis.call('HSET', 'rc:c:' .. id, 'room', room, 'peer', other, 'peerIp', oip, 'ip', ip)
      redis.call('HSET', 'rc:c:' .. other, 'room', room, 'peer', id, 'peerIp', ip, 'ip', oip)
      redis.call('EXPIRE', 'rc:c:' .. id, calls)
      redis.call('EXPIRE', 'rc:c:' .. other, calls)
      redis.call('SADD', 'rc:r:' .. id, other)
      redis.call('SADD', 'rc:r:' .. other, id)
      redis.call('EXPIRE', 'rc:r:' .. id, recent)
      redis.call('EXPIRE', 'rc:r:' .. other, recent)
      return {'matched', room, other}
    end
  end
end
if redis.call('EXISTS', t) == 0 then redis.call('RPUSH', 'rc:q', id) end
redis.call('HSET', t, 'state', 'waiting', 'ip', ip)
redis.call('EXPIRE', t, ttl)
return {'waiting'}
`;

const HIT = `
local n = redis.call('INCR', KEYS[1])
if n == 1 then redis.call('EXPIRE', KEYS[1], tonumber(ARGV[1])) end
return n
`;

/**
 * The store in Upstash Redis, shared by every instance of the application.
 * @implements {Store}
 */
export class RedisStore {
  #redis;

  /** @param {import('@upstash/redis').Redis} redis */
  constructor(redis) {
    this.#redis = redis;
  }

  /** @param {string} id @param {string} ip @returns {Promise<MatchResult>} */
  async match(id, ip) {
    const args = [id, ip, newRoomName(), WAITING_TTL_SECONDS, RECENT_SECONDS, CALL_SECONDS, SCAN].map(String);
    /** @type {string[]} */
    const r = await this.#redis.eval(MATCH, [], args);
    if (r[0] === 'matched') return { status: 'matched', room: r[1], peer: r[2] };
    if (r[0] === 'banned') return { status: 'banned' };
    return { status: 'waiting' };
  }

  /** @param {string} id */
  async leave(id) {
    await this.#redis.lrem('rc:q', 0, id);
    await this.#redis.del(`rc:t:${id}`);
  }

  /** @param {string} id @returns {Promise<Call | null>} */
  async call(id) {
    /** @type {Record<string, string> | null} */
    const c = await this.#redis.hgetall(`rc:c:${id}`);
    if (!c?.room || !c.peer) return null;
    return { room: c.room, peer: c.peer, peerIp: c.peerIp ?? '', ip: c.ip ?? '' };
  }

  /** @param {string} id @param {string} ip @param {number} seconds */
  async ban(id, ip, seconds) {
    await this.#redis.set(`rc:b:id:${id}`, '1', { ex: seconds });
    if (ip) await this.#redis.set(`rc:b:ip:${ip}`, '1', { ex: seconds });
  }

  /** @param {string} key @param {number} limit @param {number} windowSeconds */
  async hit(key, limit, windowSeconds) {
    /** @type {number} */
    const n = await this.#redis.eval(HIT, [`rc:h:${key}`], [String(windowSeconds)]);
    return n <= limit;
  }

  /** @param {string} eventId */
  async firstTime(eventId) {
    return (await this.#redis.set(`rc:e:${eventId}`, '1', { nx: true, ex: EVENT_SECONDS })) === 'OK';
  }
}
