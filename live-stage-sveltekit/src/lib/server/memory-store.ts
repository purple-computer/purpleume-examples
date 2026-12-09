import { HANDS_MAX, HAND_TTL_SECONDS, STAGE_MAX, VIEWER_TTL_SECONDS } from './store.ts';
import type { BringResult, StageList, Store, Viewer } from './store.ts';

/**
 * The store in this process's memory. It is lost on restart and not shared
 * between processes, so it suits one server process only.
 */
export class MemoryStore implements Store {
  private viewers = new Map<string, Viewer>();
  private counters = new Map<string, { count: number; until: number }>();

  constructor(private now: () => number = Date.now) {}

  async touch(id: string, name?: string): Promise<Viewer> {
    const now = this.now();
    this.sweep(now);
    const v = this.viewers.get(id) ?? { id, name: '', state: 'audience', stageIdentity: '', raisedAt: 0, seen: now };
    v.seen = now;
    if (name !== undefined) v.name = name;
    this.viewers.set(id, v);
    return { ...v };
  }

  async setHand(id: string, raised: boolean): Promise<Viewer> {
    await this.touch(id);
    const v = this.viewers.get(id)!;
    if (v.state !== 'stage') {
      v.state = raised ? 'raised' : 'audience';
      v.raisedAt = raised ? v.raisedAt || this.now() : 0;
    }
    return { ...v };
  }

  async list(): Promise<StageList> {
    const now = this.now();
    const all = [...this.viewers.values()];
    const hands = all
      .filter((v) => v.state === 'raised' && this.fresh(v, now))
      .sort((a, b) => a.raisedAt - b.raisedAt)
      .slice(0, HANDS_MAX);
    const stage = all.filter((v) => v.state === 'stage');
    return { hands: hands.map((v) => ({ ...v })), stage: stage.map((v) => ({ ...v })) };
  }

  async bring(id: string, identity: string): Promise<BringResult> {
    const v = this.viewers.get(id);
    if (!v || v.state !== 'raised' || !this.fresh(v, this.now())) return { status: 'not_raised' };
    const onStage = [...this.viewers.values()].filter((o) => o.state === 'stage').length;
    if (onStage >= STAGE_MAX) return { status: 'full' };
    v.state = 'stage';
    v.stageIdentity = identity;
    v.raisedAt = 0;
    return { status: 'ok', identity };
  }

  async sendBack(id: string): Promise<string | null> {
    const v = this.viewers.get(id);
    if (!v || v.state !== 'stage') return null;
    const identity = v.stageIdentity;
    v.state = 'audience';
    v.stageIdentity = '';
    return identity;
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

  private fresh(v: Viewer, now: number): boolean {
    return now - v.seen <= HAND_TTL_SECONDS * 1000;
  }

  private lastSweep = 0;

  /** Forgets what has expired, once a minute, so that memory does not grow. */
  private sweep(now: number): void {
    if (now - this.lastSweep < 60_000) return;
    this.lastSweep = now;
    for (const [k, c] of this.counters) if (c.until <= now) this.counters.delete(k);
    for (const [k, v] of this.viewers) if (now - v.seen > VIEWER_TTL_SECONDS * 1000) this.viewers.delete(k);
  }
}
