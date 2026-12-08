import { FEED_SIZE } from './store';
import type { FeedItem, Store } from './store';

/**
 * The store in this process's memory. It is lost on restart and not shared
 * between processes, so it suits one server process only.
 */
export class MemoryStore implements Store {
  private items: FeedItem[] = [];
  private ids = new Set<string>();
  private counters = new Map<string, { count: number; until: number }>();

  constructor(private now: () => number = Date.now) {}

  async addToFeed(item: FeedItem): Promise<boolean> {
    if (this.ids.has(item.id)) return false;
    this.ids.add(item.id);
    this.items.unshift({ ...item });
    this.items.sort((a, b) => b.at - a.at);
    for (const dropped of this.items.splice(FEED_SIZE)) this.ids.delete(dropped.id);
    return true;
  }

  async feed(): Promise<FeedItem[]> {
    return this.items.map((i) => ({ ...i }));
  }

  async hit(key: string, limit: number, windowSeconds: number): Promise<boolean> {
    const now = this.now();
    for (const [k, v] of this.counters) if (v.until <= now) this.counters.delete(k);
    const c = this.counters.get(key);
    if (!c || c.until <= now) {
      this.counters.set(key, { count: 1, until: now + windowSeconds * 1000 });
      return true;
    }
    c.count++;
    return c.count <= limit;
  }
}
