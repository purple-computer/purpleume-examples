import { Redis } from '@upstash/redis';

import { CALL_SECONDS, RECENT_SECONDS, SCAN, WAITING_TTL_SECONDS, newRoomName } from './store';
import type { Call, MatchResult, Store } from './store';

// Keys, all under "rv:":
//   rv:q          list of waiting user ids, oldest first
//   rv:t:<id>     hash: state (waiting | matched), ip, room, peer; expires while not asked for
//   rv:c:<id>     hash: the user's last call (room, peer, peerIp, ip)
//   rv:r:<id>     set: people this user was paired with recently
//   rv:b:<key>    a ban, "id:<id>" or "ip:<address>"
//   rv:h:<key>    a rate-limit counter

// One script does the whole match, so two people who ask at the same moment
// can never both take the same waiting person. Redis runs a script without
// interleaving other commands.
const MATCH = `
local id, ip, room = ARGV[1], ARGV[2], ARGV[3]
local ttl, recent, calls, scan = tonumber(ARGV[4]), tonumber(ARGV[5]), tonumber(ARGV[6]), tonumber(ARGV[7])
if redis.call('EXISTS', 'rv:b:id:' .. id) == 1 then return {'banned'} end
if ip ~= '' and redis.call('EXISTS', 'rv:b:ip:' .. ip) == 1 then return {'banned'} end
local t = 'rv:t:' .. id
if redis.call('HGET', t, 'state') == 'matched' then
  redis.call('EXPIRE', t, ttl)
  return {'matched', redis.call('HGET', t, 'room'), redis.call('HGET', t, 'peer')}
end
for _, other in ipairs(redis.call('LRANGE', 'rv:q', 0, scan - 1)) do
  if other ~= id then
    local o = 'rv:t:' .. other
    if redis.call('HGET', o, 'state') ~= 'waiting' then
      redis.call('LREM', 'rv:q', 0, other)
    elseif redis.call('SISMEMBER', 'rv:r:' .. id, other) == 0 and redis.call('SISMEMBER', 'rv:r:' .. other, id) == 0 then
      local oip = redis.call('HGET', o, 'ip') or ''
      redis.call('LREM', 'rv:q', 0, other)
      redis.call('LREM', 'rv:q', 0, id)
      redis.call('HSET', o, 'state', 'matched', 'room', room, 'peer', id)
      redis.call('EXPIRE', o, ttl)
      redis.call('DEL', t)
      redis.call('HSET', t, 'state', 'matched', 'room', room, 'peer', other, 'ip', ip)
      redis.call('EXPIRE', t, ttl)
      redis.call('DEL', 'rv:c:' .. id, 'rv:c:' .. other)
      redis.call('HSET', 'rv:c:' .. id, 'room', room, 'peer', other, 'peerIp', oip, 'ip', ip)
      redis.call('HSET', 'rv:c:' .. other, 'room', room, 'peer', id, 'peerIp', ip, 'ip', oip)
      redis.call('EXPIRE', 'rv:c:' .. id, calls)
      redis.call('EXPIRE', 'rv:c:' .. other, calls)
      redis.call('SADD', 'rv:r:' .. id, other)
      redis.call('SADD', 'rv:r:' .. other, id)
      redis.call('EXPIRE', 'rv:r:' .. id, recent)
      redis.call('EXPIRE', 'rv:r:' .. other, recent)
      return {'matched', room, other}
    end
  end
end
if redis.call('EXISTS', t) == 0 then redis.call('RPUSH', 'rv:q', id) end
redis.call('HSET', t, 'state', 'waiting', 'ip', ip)
redis.call('EXPIRE', t, ttl)
return {'waiting'}
`;

const HIT = `
local n = redis.call('INCR', KEYS[1])
if n == 1 then redis.call('EXPIRE', KEYS[1], tonumber(ARGV[1])) end
return n
`;

/** The store in Upstash Redis, shared by every instance of the application. */
export class RedisStore implements Store {
  constructor(private redis: Redis) {}

  async match(id: string, ip: string): Promise<MatchResult> {
    const args = [id, ip, newRoomName(), WAITING_TTL_SECONDS, RECENT_SECONDS, CALL_SECONDS, SCAN].map(String);
    const r = await this.redis.eval<string[], string[]>(MATCH, [], args);
    if (r[0] === 'matched') return { status: 'matched', room: r[1], peer: r[2] };
    if (r[0] === 'banned') return { status: 'banned' };
    return { status: 'waiting' };
  }

  async leave(id: string): Promise<void> {
    await this.redis.lrem('rv:q', 0, id);
    await this.redis.del(`rv:t:${id}`);
  }

  async call(id: string): Promise<Call | null> {
    const c = await this.redis.hgetall<Record<string, string>>(`rv:c:${id}`);
    if (!c?.room || !c.peer) return null;
    return { room: c.room, peer: c.peer, peerIp: c.peerIp ?? '', ip: c.ip ?? '' };
  }

  async ban(id: string, ip: string, seconds: number): Promise<void> {
    await this.redis.set(`rv:b:id:${id}`, '1', { ex: seconds });
    if (ip) await this.redis.set(`rv:b:ip:${ip}`, '1', { ex: seconds });
  }

  async hit(key: string, limit: number, windowSeconds: number): Promise<boolean> {
    const n = await this.redis.eval<string[], number>(HIT, [`rv:h:${key}`], [String(windowSeconds)]);
    return n <= limit;
  }
}
