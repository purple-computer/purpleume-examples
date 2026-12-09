import { CALL_SECONDS, RECENT_SECONDS, SCAN, WAITING_TTL_SECONDS, newRoomName } from './store.ts';
import type { Call, MatchResult, Store } from './store.ts';

type Ticket = { ip: string; seen: number } & ({ state: 'waiting' } | { state: 'matched'; room: string; peer: string });

/**
 * The store in this process's memory. It is lost on restart and not shared
 * between processes, so it suits one server process only.
 */
export class MemoryStore implements Store {
  private queue: string[] = [];
  private tickets = new Map<string, Ticket>();
  private calls = new Map<string, Call & { until: number }>();
  private recent = new Map<string, Map<string, number>>();
  private bans = new Map<string, number>();
  private counters = new Map<string, { count: number; until: number }>();

  constructor(private now: () => number = Date.now) {}

  async match(id: string, ip: string): Promise<MatchResult> {
    const now = this.now();
    this.sweep(now);
    if (this.banned(`id:${id}`, now) || (ip && this.banned(`ip:${ip}`, now))) return { status: 'banned' };

    // Like a key with an expiry in Redis: a match nobody asked about for a
    // while is gone.
    const own = this.tickets.get(id);
    if (own && now - own.seen > WAITING_TTL_SECONDS * 1000) this.tickets.delete(id);
    if (own?.state === 'matched' && this.tickets.has(id)) {
      own.seen = now;
      return { status: 'matched', room: own.room, peer: own.peer };
    }

    this.queue = this.queue.filter((other) => this.alive(other, now));
    for (const other of this.queue.slice(0, SCAN)) {
      if (other === id || this.wereRecent(id, other, now)) continue;
      const theirs = this.tickets.get(other)!;
      const room = newRoomName();
      this.queue = this.queue.filter((q) => q !== id && q !== other);
      this.tickets.set(other, { state: 'matched', room, peer: id, ip: theirs.ip, seen: theirs.seen });
      this.tickets.set(id, { state: 'matched', room, peer: other, ip, seen: now });
      const until = now + CALL_SECONDS * 1000;
      this.calls.set(id, { room, peer: other, peerIp: theirs.ip, ip, until });
      this.calls.set(other, { room, peer: id, peerIp: ip, ip: theirs.ip, until });
      this.remember(id, other, now);
      this.remember(other, id, now);
      return { status: 'matched', room, peer: other };
    }

    if (!this.queue.includes(id)) this.queue.push(id);
    this.tickets.set(id, { state: 'waiting', ip, seen: now });
    return { status: 'waiting' };
  }

  async leave(id: string): Promise<void> {
    this.queue = this.queue.filter((q) => q !== id);
    this.tickets.delete(id);
  }

  async call(id: string): Promise<Call | null> {
    const c = this.calls.get(id);
    if (!c || c.until <= this.now()) return null;
    return { room: c.room, peer: c.peer, peerIp: c.peerIp, ip: c.ip };
  }

  async ban(id: string, ip: string, seconds: number): Promise<void> {
    const until = this.now() + seconds * 1000;
    this.bans.set(`id:${id}`, until);
    if (ip) this.bans.set(`ip:${ip}`, until);
  }

  async hit(key: string, limit: number, windowSeconds: number): Promise<boolean> {
    const now = this.now();
    const c = this.counters.get(key);
    if (!c || c.until <= now) {
      this.counters.set(key, { count: 1, until: now + windowSeconds * 1000 });
      return true;
    }
    c.count++;
    return c.count <= limit;
  }

  private lastSweep = 0;

  /** Forgets what has expired, once a minute, so that memory does not grow. */
  private sweep(now: number): void {
    if (now - this.lastSweep < 60_000) return;
    this.lastSweep = now;
    for (const [k, v] of this.counters) if (v.until <= now) this.counters.delete(k);
    for (const [k, v] of this.bans) if (v <= now) this.bans.delete(k);
    for (const [k, v] of this.calls) if (v.until <= now) this.calls.delete(k);
    for (const [k, m] of this.recent) {
      for (const [o, until] of m) if (until <= now) m.delete(o);
      if (m.size === 0) this.recent.delete(k);
    }
    for (const [k, t] of this.tickets) {
      if (now - t.seen > Math.max(WAITING_TTL_SECONDS, 60) * 1000) this.tickets.delete(k);
    }
  }

  private alive(id: string, now: number): boolean {
    const t = this.tickets.get(id);
    if (t?.state === 'waiting' && now - t.seen <= WAITING_TTL_SECONDS * 1000) return true;
    if (t?.state === 'waiting') this.tickets.delete(id);
    return false;
  }

  private banned(key: string, now: number): boolean {
    const until = this.bans.get(key);
    return until !== undefined && until > now;
  }

  private remember(id: string, other: string, now: number): void {
    const m = this.recent.get(id) ?? new Map<string, number>();
    m.set(other, now + RECENT_SECONDS * 1000);
    this.recent.set(id, m);
  }

  private wereRecent(a: string, b: string, now: number): boolean {
    const until = this.recent.get(a)?.get(b);
    return until !== undefined && until > now;
  }
}
