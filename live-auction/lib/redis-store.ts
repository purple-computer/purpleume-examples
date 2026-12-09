import type { Redis } from '@upstash/redis';

import type { AuctionState, Bid, BidResult, Lot } from './auction';
import type { Store } from './store';

// Keys:
//   auc:lot  hash: item, start, increment, status, bids, and the high bid
//            (high, bidder, name, at) once there is one
//   auc:seq  the number of the last change
// Every change is a Lua script, which Redis runs as one step.

const OPEN = `
if redis.call('HGET', KEYS[1], 'status') == 'open' then return 0 end
redis.call('DEL', KEYS[1])
redis.call('HSET', KEYS[1], 'item', ARGV[1], 'start', ARGV[2], 'increment', ARGV[3], 'status', 'open', 'bids', 0)
return redis.call('INCR', KEYS[2])
`;

const CLOSE = `
if redis.call('HGET', KEYS[1], 'status') ~= 'open' then return 0 end
if redis.call('HEXISTS', KEYS[1], 'high') == 1 then
  redis.call('HSET', KEYS[1], 'status', 'sold')
else
  redis.call('HSET', KEYS[1], 'status', 'unsold')
end
return redis.call('INCR', KEYS[2])
`;

// The same rule as applyBid in lib/auction.ts.
const BID = `
if redis.call('HGET', KEYS[1], 'status') ~= 'open' then return {0, 'no_open_lot', 0} end
local high = redis.call('HGET', KEYS[1], 'high')
local minimum
if high then
  minimum = tonumber(high) + tonumber(redis.call('HGET', KEYS[1], 'increment'))
else
  minimum = tonumber(redis.call('HGET', KEYS[1], 'start'))
end
if tonumber(ARGV[1]) < minimum then return {0, 'too_low', minimum} end
redis.call('HSET', KEYS[1], 'high', ARGV[1], 'bidder', ARGV[2], 'name', ARGV[3], 'at', ARGV[4])
redis.call('HINCRBY', KEYS[1], 'bids', 1)
return {1, 'ok', redis.call('INCR', KEYS[2])}
`;

const KEYS = ['auc:lot', 'auc:seq'];

/** The auction in Upstash Redis, shared by every instance of the application. */
export class RedisStore implements Store {
  constructor(private redis: Redis) {}

  async state(): Promise<AuctionState> {
    const [hash, seq] = await Promise.all([this.redis.hgetall<Record<string, string | number>>(KEYS[0]), this.redis.get<number>(KEYS[1])]);
    return { seq: Number(seq ?? 0), lot: hash && hash.status ? lotFrom(hash) : null };
  }
  async openLot(item: string, startPrice: number, increment: number): Promise<AuctionState | null> {
    const seq = await this.redis.eval<string[], number>(OPEN, KEYS, [item, String(startPrice), String(increment)]);
    return seq === 0 ? null : this.state();
  }
  async closeLot(): Promise<AuctionState | null> {
    const seq = await this.redis.eval<string[], number>(CLOSE, KEYS, []);
    return seq === 0 ? null : this.state();
  }
  async placeBid(bid: Bid): Promise<BidResult> {
    const [ok, reason, minimum] = await this.redis.eval<string[], [number, string, number]>(BID, KEYS, [String(bid.amount), bid.bidder, bid.name, String(bid.at)]);
    if (ok !== 1) return reason === 'too_low' ? { ok: false, reason, minimum: Number(minimum) } : { ok: false, reason: 'no_open_lot' };
    return { ok: true, state: await this.state() };
  }
}

function lotFrom(h: Record<string, string | number>): Lot {
  return {
    item: String(h.item),
    startPrice: Number(h.start),
    increment: Number(h.increment),
    status: h.status as Lot['status'],
    bids: Number(h.bids ?? 0),
    high: h.high === undefined ? null : { amount: Number(h.high), bidder: String(h.bidder), name: String(h.name), at: Number(h.at) },
  };
}
