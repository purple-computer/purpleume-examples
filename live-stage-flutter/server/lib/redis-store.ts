import { Redis } from '@upstash/redis';

import { HANDS_MAX, HAND_TTL_SECONDS, STAGE_MAX, VIEWER_TTL_SECONDS } from './store.js';
import type { BringResult, StageList, Store, Viewer, ViewerState } from './store.js';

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

type Row = [string, string, string, string, string];

function toViewer(id: string, r: Row): Viewer {
  return {
    id,
    name: String(r[0]),
    state: String(r[1]) as ViewerState,
    stageIdentity: String(r[2]),
    raisedAt: Number(r[3]),
    seen: Number(r[4]),
  };
}

/** The store in Upstash Redis, shared by every instance of the application. */
export class RedisStore implements Store {
  constructor(private redis: Redis) {}

  async touch(id: string, name?: string): Promise<Viewer> {
    const args = [id, Date.now(), VIEWER_TTL_SECONDS, name === undefined ? 0 : 1, name ?? ''].map(String);
    return toViewer(id, await this.redis.eval<string[], Row>(TOUCH, [], args));
  }

  async setHand(id: string, raised: boolean): Promise<Viewer> {
    const args = [id, Date.now(), VIEWER_TTL_SECONDS, raised ? 1 : 0].map(String);
    return toViewer(id, await this.redis.eval<string[], Row>(HAND, [], args));
  }

  async list(): Promise<StageList> {
    const args = [Date.now(), HAND_TTL_SECONDS * 1000, HANDS_MAX].map(String);
    const [hands, stage] = await this.redis.eval<string[], [string[][], string[][]]>(LIST, [], args);
    const rows = (list: string[][]) => list.map((r) => toViewer(String(r[0]), r.slice(1) as Row));
    return { hands: rows(hands), stage: rows(stage) };
  }

  async bring(id: string, identity: string): Promise<BringResult> {
    const args = [id, identity, Date.now(), HAND_TTL_SECONDS * 1000, STAGE_MAX].map(String);
    const r = String(await this.redis.eval<string[], string>(BRING, [], args));
    if (r === 'ok') return { status: 'ok', identity };
    return { status: r === 'full' ? 'full' : 'not_raised' };
  }

  async sendBack(id: string): Promise<string | null> {
    const r = String(await this.redis.eval<string[], string>(SEND_BACK, [], [id]));
    return r || null;
  }

  async hit(key: string, limit: number, windowSeconds: number): Promise<boolean> {
    const n = await this.redis.eval<string[], number>(HIT, [`ls:h:${key}`], [String(windowSeconds)]);
    return Number(n) <= limit;
  }
}
