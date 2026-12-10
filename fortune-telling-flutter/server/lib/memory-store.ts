import { mergePresence } from './billing.js';
import type { EndReason, Presence } from './billing.js';
import type { AuthorizeResult, Reading, Store } from './store.js';

/**
 * The store in this process's memory. It is lost on restart and not shared
 * between processes, so it suits one server process only.
 */
export class MemoryStore implements Store {
  private readings = new Map<string, Reading>();
  private presence = new Map<string, Map<string, Presence>>();
  private keys = new Map<string, number>();
  private counters = new Map<string, { count: number; until: number }>();
  private readerUntil = 0;

  constructor(private now: () => number = Date.now) {}

  async create(reading: Reading): Promise<void> {
    this.readings.set(reading.id, { ...reading });
  }

  async setCheckout(id: string, sessionId: string, url: string): Promise<void> {
    const r = this.readings.get(id);
    if (r) Object.assign(r, { checkoutSessionId: sessionId, checkoutUrl: url });
  }

  async reading(id: string): Promise<Reading | null> {
    const r = this.readings.get(id);
    return r ? { ...r } : null;
  }

  async recent(limit: number): Promise<Reading[]> {
    return [...this.readings.values()]
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, limit)
      .map((r) => ({ ...r }));
  }

  async active(): Promise<Reading[]> {
    return [...this.readings.values()].filter((r) => r.status === 'authorized' || r.status === 'settling').map((r) => ({ ...r }));
  }

  async authorize(id: string, paymentIntentId: string, now: number): Promise<AuthorizeResult> {
    const r = this.readings.get(id);
    if (!r) return 'missing';
    if (r.status !== 'pending') return r.paymentIntentId === paymentIntentId ? 'already' : 'missing';
    Object.assign(r, { status: 'authorized', paymentIntentId, authorizedAt: now });
    return 'authorized';
  }

  async expire(id: string, sessionId: string): Promise<void> {
    const r = this.readings.get(id);
    if (r && r.status === 'pending' && r.checkoutSessionId === sessionId) r.status = 'expired';
  }

  async end(id: string, reason: EndReason, now: number): Promise<boolean> {
    const r = this.readings.get(id);
    if (!r || r.status !== 'authorized' || r.endedAt !== null) return false;
    Object.assign(r, { endedAt: now, endReason: reason });
    return true;
  }

  async claimSettle(id: string, minutes: number): Promise<Reading | null> {
    const r = this.readings.get(id);
    if (!r || r.status !== 'authorized' || r.endedAt === null) return null;
    r.status = 'settling';
    r.billedMinutes ??= minutes;
    return { ...r };
  }

  async settled(id: string, status: 'charged' | 'released', amount: number): Promise<void> {
    const r = this.readings.get(id);
    if (r && r.status === 'settling') Object.assign(r, { status, amount });
  }

  async settleFailed(id: string): Promise<void> {
    const r = this.readings.get(id);
    if (r && r.status === 'settling') r.status = 'authorized';
  }

  async addPresence(readingId: string, update: Presence): Promise<void> {
    let m = this.presence.get(readingId);
    if (!m) this.presence.set(readingId, (m = new Map()));
    m.set(update.sid, mergePresence(m.get(update.sid), update));
  }

  async presences(readingId: string): Promise<Presence[]> {
    return [...(this.presence.get(readingId)?.values() ?? [])].map((p) => ({ ...p }));
  }

  async readerHeartbeat(until: number): Promise<void> {
    this.readerUntil = until;
  }

  async readerAvailableUntil(): Promise<number> {
    return this.readerUntil;
  }

  async seen(key: string): Promise<boolean> {
    const until = this.keys.get(key);
    return until !== undefined && until > this.now();
  }

  async remember(key: string, seconds: number): Promise<void> {
    this.keys.set(key, this.now() + seconds * 1000);
  }

  async hit(key: string, limit: number, windowSeconds: number): Promise<boolean> {
    const now = this.now();
    this.sweep(now);
    const c = this.counters.get(key);
    if (!c || c.until <= now) {
      this.counters.set(key, { count: 1, until: now + windowSeconds * 1000 });
      return true;
    }
    c.count++;
    return c.count <= limit;
  }

  private lastSweep = 0;

  /** Forgets expired counters and keys, once a minute, so that memory does not grow. */
  private sweep(now: number): void {
    if (now - this.lastSweep < 60_000) return;
    this.lastSweep = now;
    for (const [k, v] of this.counters) if (v.until <= now) this.counters.delete(k);
    for (const [k, v] of this.keys) if (v <= now) this.keys.delete(k);
  }
}
