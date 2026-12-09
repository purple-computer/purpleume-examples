// Where the stage state lives: who raised a hand, who is on stage, and the
// rate-limit counters. Two implementations: memory (one process: your
// computer, Render, the container) and Upstash Redis (Vercel, where every
// request may run in a new instance). Vercel does not turn files whose name
// starts with "_" into functions.
import { randomUUID } from 'node:crypto';

/** @typedef {'audience' | 'raised' | 'stage'} ViewerState */
/**
 * @typedef {object} Viewer
 * @property {string} id The viewer's id from their cookie. Their identity in the room while they watch.
 * @property {string} name The name they typed, shown to the host and, on stage, to everyone.
 * @property {ViewerState} state
 * @property {string} stageIdentity Their identity while on stage: a new one for each turn, so a token from an earlier turn cannot bring them back.
 * @property {number} raisedAt When they raised their hand (ms), 0 when it is down.
 * @property {number} seen When their page last asked the server anything (ms).
 */
/** @typedef {{ hands: Viewer[], stage: Viewer[] }} StageList */
/** @typedef {{ status: 'ok', identity: string } | { status: 'not_raised' } | { status: 'full' }} BringResult */
/**
 * @typedef {object} Store
 * @property {(id: string, name?: string) => Promise<Viewer>} touch The viewer, or a new one in the audience; notes that their page is still open, and sets the name when given.
 * @property {(id: string, raised: boolean) => Promise<Viewer>} setHand Raises or lowers the hand. A viewer on stage stays on stage.
 * @property {() => Promise<StageList>} list Raised hands, oldest first, of pages that asked within HAND_TTL_SECONDS, and the viewers on stage.
 * @property {(id: string, identity: string) => Promise<BringResult>} bring Moves a raised hand to the stage, unless the hand is down or the stage is full.
 * @property {(id: string) => Promise<string | null>} sendBack Back to the audience; the stage identity they had, or null.
 * @property {(key: string, limit: number, windowSeconds: number) => Promise<boolean>} hit Counts one request in a fixed window; false when over the limit.
 */

/** A raised hand whose page has not asked for this long is dropped: they closed the page. */
export const HAND_TTL_SECONDS = 20;
/** How many viewers can be on stage at once, besides the host. */
export const STAGE_MAX = 3;
/** How long a viewer is remembered after their page last asked. */
export const VIEWER_TTL_SECONDS = 24 * 3600;
/** How many raised hands the host sees at most. */
export const HANDS_MAX = 50;

/** @param {string} id */
export function newStageIdentity(id) {
  return `${id}.stage-${randomUUID().slice(0, 8)}`;
}

/**
 * The store in this process's memory. It is lost on restart and not shared
 * between processes, so it suits one server process only.
 * @implements {Store}
 */
export class MemoryStore {
  /** @type {Map<string, Viewer>} */
  #viewers = new Map();
  /** @type {Map<string, { count: number, until: number }>} */
  #counters = new Map();
  #lastSweep = 0;
  #now;

  constructor(now = Date.now) {
    this.#now = now;
  }

  /** @param {string} id @param {string} [name] */
  async touch(id, name) {
    const now = this.#now();
    this.#sweep(now);
    /** @type {Viewer} */
    const v = this.#viewers.get(id) ?? { id, name: '', state: 'audience', stageIdentity: '', raisedAt: 0, seen: now };
    v.seen = now;
    if (name !== undefined) v.name = name;
    this.#viewers.set(id, v);
    return { ...v };
  }

  /** @param {string} id @param {boolean} raised */
  async setHand(id, raised) {
    await this.touch(id);
    const v = /** @type {Viewer} */ (this.#viewers.get(id));
    if (v.state !== 'stage') {
      v.state = raised ? 'raised' : 'audience';
      v.raisedAt = raised ? v.raisedAt || this.#now() : 0;
    }
    return { ...v };
  }

  async list() {
    const now = this.#now();
    const all = [...this.#viewers.values()];
    const hands = all
      .filter((v) => v.state === 'raised' && this.#fresh(v, now))
      .sort((a, b) => a.raisedAt - b.raisedAt)
      .slice(0, HANDS_MAX);
    const stage = all.filter((v) => v.state === 'stage');
    return { hands: hands.map((v) => ({ ...v })), stage: stage.map((v) => ({ ...v })) };
  }

  /** @param {string} id @param {string} identity @returns {Promise<BringResult>} */
  async bring(id, identity) {
    const v = this.#viewers.get(id);
    if (!v || v.state !== 'raised' || !this.#fresh(v, this.#now())) return { status: 'not_raised' };
    const onStage = [...this.#viewers.values()].filter((o) => o.state === 'stage').length;
    if (onStage >= STAGE_MAX) return { status: 'full' };
    v.state = 'stage';
    v.stageIdentity = identity;
    v.raisedAt = 0;
    return { status: 'ok', identity };
  }

  /** @param {string} id */
  async sendBack(id) {
    const v = this.#viewers.get(id);
    if (!v || v.state !== 'stage') return null;
    const identity = v.stageIdentity;
    v.state = 'audience';
    v.stageIdentity = '';
    return identity;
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

  /** @param {Viewer} v @param {number} now */
  #fresh(v, now) {
    return now - v.seen <= HAND_TTL_SECONDS * 1000;
  }

  /** Forgets what has expired, once a minute, so that memory does not grow. @param {number} now */
  #sweep(now) {
    if (now - this.#lastSweep < 60_000) return;
    this.#lastSweep = now;
    for (const [k, c] of this.#counters) if (c.until <= now) this.#counters.delete(k);
    for (const [k, v] of this.#viewers) if (now - v.seen > VIEWER_TTL_SECONDS * 1000) this.#viewers.delete(k);
  }
}

// Keys, all under "ls:":
//   ls:v:<id>     hash: name, state (audience | raised | stage), stage (stage identity), raisedAt, seen
//   ls:hands      sorted set: ids of raised hands, by the time they were raised
//   ls:stage      set: ids of the viewers on stage
//   ls:h:<key>    a rate-limit counter
//
// Each change is one Lua script: Redis runs a script without interleaving
// other commands, so two hosts' clicks at the same moment cannot put a fourth
// guest on a stage of three.

// Returns the viewer as {name, state, stage, raisedAt, seen}, every value a string.
const VIEWER = `
local function viewer(key)
  local v = redis.call('HMGET', key, 'name', 'state', 'stage', 'raisedAt', 'seen')
  return {v[1] or '', v[2] or 'audience', v[3] or '', v[4] or '0', v[5] or '0'}
end
`;

// ARGV: id, now (ms), ttl (s), hasName (0/1), name
const TOUCH = `${VIEWER}
local key = 'ls:v:' .. ARGV[1]
if redis.call('EXISTS', key) == 0 then
  redis.call('HSET', key, 'state', 'audience', 'name', '', 'stage', '', 'raisedAt', '0')
end
redis.call('HSET', key, 'seen', ARGV[2])
if ARGV[4] == '1' then redis.call('HSET', key, 'name', ARGV[5]) end
redis.call('EXPIRE', key, tonumber(ARGV[3]))
return viewer(key)
`;

// ARGV: id, now (ms), ttl (s), raised (0/1)
const HAND = `${VIEWER}
local id = ARGV[1]
local key = 'ls:v:' .. id
if redis.call('EXISTS', key) == 0 then
  redis.call('HSET', key, 'state', 'audience', 'name', '', 'stage', '', 'raisedAt', '0')
end
redis.call('HSET', key, 'seen', ARGV[2])
redis.call('EXPIRE', key, tonumber(ARGV[3]))
if redis.call('HGET', key, 'state') ~= 'stage' then
  if ARGV[4] == '1' then
    local at = redis.call('HGET', key, 'raisedAt')
    if not at or at == '0' then at = ARGV[2] end
    redis.call('HSET', key, 'state', 'raised', 'raisedAt', at)
    redis.call('ZADD', 'ls:hands', tonumber(at), id)
  else
    redis.call('HSET', key, 'state', 'audience', 'raisedAt', '0')
    redis.call('ZREM', 'ls:hands', id)
  end
end
return viewer(key)
`;

// ARGV: now (ms), hand ttl (ms), max hands. Returns {hands, stage}: lists of
// {id, name, state, stage, raisedAt, seen}. Drops entries whose viewer is gone.
const LIST = `${VIEWER}
local now, ttl, max = tonumber(ARGV[1]), tonumber(ARGV[2]), tonumber(ARGV[3])
local hands, stage = {}, {}
for _, id in ipairs(redis.call('ZRANGE', 'ls:hands', 0, -1)) do
  local v = viewer('ls:v:' .. id)
  if v[2] ~= 'raised' then
    redis.call('ZREM', 'ls:hands', id)
  elseif #hands < max and now - tonumber(v[5]) <= ttl then
    table.insert(hands, {id, v[1], v[2], v[3], v[4], v[5]})
  end
end
for _, id in ipairs(redis.call('SMEMBERS', 'ls:stage')) do
  local v = viewer('ls:v:' .. id)
  if v[2] ~= 'stage' then
    redis.call('SREM', 'ls:stage', id)
  else
    table.insert(stage, {id, v[1], v[2], v[3], v[4], v[5]})
  end
end
return {hands, stage}
`;

// ARGV: id, identity, now (ms), hand ttl (ms), stage max
const BRING = `
local id = ARGV[1]
local key = 'ls:v:' .. id
local v = redis.call('HMGET', key, 'state', 'seen')
if v[1] ~= 'raised' or tonumber(ARGV[3]) - tonumber(v[2] or '0') > tonumber(ARGV[4]) then return 'not_raised' end
for _, other in ipairs(redis.call('SMEMBERS', 'ls:stage')) do
  if redis.call('HGET', 'ls:v:' .. other, 'state') ~= 'stage' then redis.call('SREM', 'ls:stage', other) end
end
if redis.call('SCARD', 'ls:stage') >= tonumber(ARGV[5]) then return 'full' end
redis.call('HSET', key, 'state', 'stage', 'stage', ARGV[2], 'raisedAt', '0')
redis.call('ZREM', 'ls:hands', id)
redis.call('SADD', 'ls:stage', id)
return 'ok'
`;

// ARGV: id. Returns the stage identity, or '' when the viewer was not on stage.
const SEND_BACK = `
local id = ARGV[1]
local key = 'ls:v:' .. id
redis.call('SREM', 'ls:stage', id)
if redis.call('HGET', key, 'state') ~= 'stage' then return '' end
local identity = redis.call('HGET', key, 'stage') or ''
redis.call('HSET', key, 'state', 'audience', 'stage', '')
return identity
`;

const HIT = `
local n = redis.call('INCR', KEYS[1])
if n == 1 then redis.call('EXPIRE', KEYS[1], tonumber(ARGV[1])) end
return n
`;

/** @typedef {[string, string, string, string, string]} Row */

/** @param {string} id @param {Row} r @returns {Viewer} */
function toViewer(id, r) {
  return {
    id,
    name: String(r[0]),
    state: /** @type {ViewerState} */ (String(r[1])),
    stageIdentity: String(r[2]),
    raisedAt: Number(r[3]),
    seen: Number(r[4]),
  };
}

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

  /** @param {string} id @param {string} [name] */
  async touch(id, name) {
    const args = [id, Date.now(), VIEWER_TTL_SECONDS, name === undefined ? 0 : 1, name ?? ''].map(String);
    return toViewer(id, await this.#redis.eval(TOUCH, [], args));
  }

  /** @param {string} id @param {boolean} raised */
  async setHand(id, raised) {
    const args = [id, Date.now(), VIEWER_TTL_SECONDS, raised ? 1 : 0].map(String);
    return toViewer(id, await this.#redis.eval(HAND, [], args));
  }

  async list() {
    const args = [Date.now(), HAND_TTL_SECONDS * 1000, HANDS_MAX].map(String);
    /** @type {[string[][], string[][]]} */
    const [hands, stage] = await this.#redis.eval(LIST, [], args);
    /** @param {string[][]} rows */
    const viewers = (rows) => rows.map((r) => toViewer(String(r[0]), /** @type {Row} */ (r.slice(1))));
    return { hands: viewers(hands), stage: viewers(stage) };
  }

  /** @param {string} id @param {string} identity @returns {Promise<BringResult>} */
  async bring(id, identity) {
    const args = [id, identity, Date.now(), HAND_TTL_SECONDS * 1000, STAGE_MAX].map(String);
    const r = String(await this.#redis.eval(BRING, [], args));
    if (r === 'ok') return { status: 'ok', identity };
    return { status: r === 'full' ? 'full' : 'not_raised' };
  }

  /** @param {string} id */
  async sendBack(id) {
    const r = String(await this.#redis.eval(SEND_BACK, [], [id]));
    return r || null;
  }

  /** @param {string} key @param {number} limit @param {number} windowSeconds */
  async hit(key, limit, windowSeconds) {
    const n = await this.#redis.eval(HIT, [`ls:h:${key}`], [String(windowSeconds)]);
    return Number(n) <= limit;
  }
}
