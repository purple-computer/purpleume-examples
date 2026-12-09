import { DEFAULT_PREFIX, KEEP_SECONDS, expiry, newCallId } from './store';
import type { Call, EndReason, StartResult, Store } from './store';

/**
 * The store in this process's memory. It is lost on restart and not shared
 * between processes, so it suits one server process only.
 */
export class MemoryStore implements Store {
  private calls = new Map<string, Call>();
  /** The latest call of each user. */
  private latest = new Map<string, string>();
  private blocks = new Map<string, number>();
  private seen = new Map<string, number>();
  private counters = new Map<string, { count: number; until: number }>();

  constructor(
    private now: () => number = Date.now,
    private prefix: string = DEFAULT_PREFIX,
  ) {}

  async start(caller: string, callee: string): Promise<StartResult> {
    const now = this.now();
    this.sweep(now);
    if (this.isBlocked(caller, callee, now)) return { ok: false, reason: 'blocked' };
    for (const user of [caller, callee]) {
      const call = this.current(user, now);
      if (call && call.state !== 'ended') return { ok: false, reason: 'busy' };
    }
    const call: Call = { id: newCallId(this.prefix), caller, callee, state: 'ringing', created: now, callerSeen: now, calleeSeen: 0 };
    this.calls.set(call.id, call);
    this.latest.set(caller, call.id);
    this.latest.set(callee, call.id);
    return { ok: true, call: { ...call } };
  }

  async poll(userId: string): Promise<Call | null> {
    const now = this.now();
    const call = this.current(userId, now);
    if (!call) return null;
    if (call.state !== 'ended') {
      if (call.caller === userId) call.callerSeen = now;
      else call.calleeSeen = now;
    }
    return { ...call };
  }

  async get(id: string): Promise<Call | null> {
    const call = this.read(id, this.now());
    return call ? { ...call } : null;
  }

  async accept(id: string, userId: string): Promise<Call | null> {
    const now = this.now();
    const call = this.read(id, now);
    if (!call || call.state !== 'ringing' || call.callee !== userId) return null;
    call.state = 'active';
    call.calleeSeen = now;
    return { ...call };
  }

  async end(id: string, reason: EndReason, by: string | null): Promise<Call | null> {
    const call = this.read(id, this.now());
    if (!call) return null;
    if (call.state !== 'ended') {
      call.state = 'ended';
      call.reason = reason;
      if (by) call.endedBy = by;
    }
    return { ...call };
  }

  async block(blocker: string, blocked: string, seconds: number): Promise<void> {
    this.blocks.set(`${blocker}|${blocked}`, this.now() + seconds * 1000);
  }

  async once(key: string, seconds: number): Promise<boolean> {
    const now = this.now();
    const until = this.seen.get(key);
    if (until !== undefined && until > now) return false;
    this.seen.set(key, now + seconds * 1000);
    return true;
  }

  async forget(key: string): Promise<void> {
    this.seen.delete(key);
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

  private current(userId: string, now: number): Call | null {
    const id = this.latest.get(userId);
    return id ? this.read(id, now) : null;
  }

  /** The call, ended first if it has run out (see `expiry`). */
  private read(id: string, now: number): Call | null {
    const call = this.calls.get(id);
    if (!call || now - call.created > KEEP_SECONDS * 1000) return null;
    const reason = expiry(call, now);
    if (reason) {
      call.state = 'ended';
      call.reason = reason;
    }
    return call;
  }

  private isBlocked(a: string, b: string, now: number): boolean {
    return [`${a}|${b}`, `${b}|${a}`].some((k) => (this.blocks.get(k) ?? 0) > now);
  }

  private lastSweep = 0;

  /** Forgets what has expired, once a minute, so that memory does not grow. */
  private sweep(now: number): void {
    if (now - this.lastSweep < 60_000) return;
    this.lastSweep = now;
    for (const [k, v] of this.counters) if (v.until <= now) this.counters.delete(k);
    for (const [k, v] of this.blocks) if (v <= now) this.blocks.delete(k);
    for (const [k, v] of this.seen) if (v <= now) this.seen.delete(k);
    for (const [k, c] of this.calls) if (now - c.created > KEEP_SECONDS * 1000) this.calls.delete(k);
    for (const [u, id] of this.latest) if (!this.calls.has(id)) this.latest.delete(u);
  }
}
