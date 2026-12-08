import { Redis } from '@upstash/redis';

import { FEED_SIZE } from './store';
import type { FeedItem, Store } from './store';

// Keys, all under "ma:":
//   ma:feed       sorted set of feed items (JSON), by time
//   ma:seen:<id>  an event id that is in the feed, for a week
//   ma:h:<key>    a rate-limit counter

const ADD = `
if redis.call('SET', KEYS[2], '1', 'NX', 'EX', 604800) == false then return 0 end
redis.call('ZADD', KEYS[1], ARGV[1], ARGV[2])
redis.call('ZREMRANGEBYRANK', KEYS[1], 0, -1 - tonumber(ARGV[3]))
return 1
`;

const HIT = `
local n = redis.call('INCR', KEYS[1])
if n == 1 then redis.call('EXPIRE', KEYS[1], tonumber(ARGV[1])) end
return n
`;

/** The store in Upstash Redis, shared by every instance of the application. */
export class RedisStore implements Store {
  private redis: Redis;

  constructor(url: string, token: string) {
    this.redis = new Redis({ url, token, automaticDeserialization: false });
  }

  async addToFeed(item: FeedItem): Promise<boolean> {
    // One script: the id check and the insert cannot interleave with another
    // delivery of the same event.
    const added = await this.redis.eval(ADD, ['ma:feed', `ma:seen:${item.id}`], [String(item.at), JSON.stringify(item), String(FEED_SIZE)]);
    return Number(added) === 1;
  }

  async feed(): Promise<FeedItem[]> {
    const raw = await this.redis.zrange<string[]>('ma:feed', 0, FEED_SIZE - 1, { rev: true });
    return raw.map((s) => JSON.parse(s) as FeedItem);
  }

  async hit(key: string, limit: number, windowSeconds: number): Promise<boolean> {
    const n = await this.redis.eval<string[], number>(HIT, [`ma:h:${key}`], [String(windowSeconds)]);
    return Number(n) <= limit;
  }
}
