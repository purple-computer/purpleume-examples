import { CLASS_SECONDS } from './store.js';
import type { ClassInfo, Session, Store } from './store.js';

type Entry<T> = { value: T; until: number };

/**
 * The store in this process's memory. It is lost on restart and not shared
 * between processes, so it suits one server process only.
 */
export class MemoryStore implements Store {
  private classes = new Map<string, Entry<ClassInfo>>();
  private sessions = new Map<string, Entry<Session>>();
  private students = new Map<string, Set<string>>();
  private allowed = new Map<string, Set<string>>();
  private raised = new Map<string, Set<string>>();
  private counters = new Map<string, { count: number; until: number }>();

  constructor(private now: () => number = Date.now) {}

  async createClass(code: string, info: ClassInfo): Promise<boolean> {
    this.sweep();
    if (this.live(this.classes.get(code))) return false;
    this.classes.set(code, { value: info, until: this.now() + CLASS_SECONDS * 1000 });
    this.students.set(code, new Set());
    this.allowed.set(code, new Set());
    this.raised.set(code, new Set());
    return true;
  }

  async getClass(code: string): Promise<ClassInfo | null> {
    const entry = this.classes.get(code);
    return this.live(entry) ? entry!.value : null;
  }

  async endClass(code: string): Promise<void> {
    this.classes.delete(code);
    this.students.delete(code);
    this.allowed.delete(code);
    this.raised.delete(code);
  }

  async setSession(id: string, session: Session): Promise<void> {
    this.sweep();
    this.sessions.set(id, { value: session, until: this.now() + CLASS_SECONDS * 1000 });
  }

  async getSession(id: string): Promise<Session | null> {
    const entry = this.sessions.get(id);
    return this.live(entry) ? entry!.value : null;
  }

  async deleteSession(id: string): Promise<void> {
    this.sessions.delete(id);
  }

  async addStudent(code: string, identity: string): Promise<void> {
    this.students.get(code)?.add(identity);
  }

  async isStudent(code: string, identity: string): Promise<boolean> {
    return (await this.getClass(code)) !== null && (this.students.get(code)?.has(identity) ?? false);
  }

  async setHand(code: string, identity: string, raised: boolean): Promise<void> {
    const set = this.raised.get(code);
    if (!set) return;
    if (raised) set.add(identity);
    else set.delete(identity);
  }

  async hands(code: string): Promise<string[]> {
    return (await this.getClass(code)) !== null ? [...(this.raised.get(code) ?? [])] : [];
  }

  async setAllowed(code: string, identity: string, allowed: boolean): Promise<void> {
    const set = this.allowed.get(code);
    if (!set) return;
    if (allowed) set.add(identity);
    else set.delete(identity);
  }

  async isAllowed(code: string, identity: string): Promise<boolean> {
    return (await this.getClass(code)) !== null && (this.allowed.get(code)?.has(identity) ?? false);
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

  private live<T>(entry: Entry<T> | undefined): boolean {
    return entry !== undefined && entry.until > this.now();
  }

  private lastSweep = 0;

  /** Forgets what has expired, once a minute, so that memory does not grow. */
  private sweep(): void {
    const now = this.now();
    if (now - this.lastSweep < 60_000) return;
    this.lastSweep = now;
    for (const [k, v] of this.counters) if (v.until <= now) this.counters.delete(k);
    for (const [k, v] of this.sessions) if (v.until <= now) this.sessions.delete(k);
    for (const [k, v] of this.classes) if (v.until <= now) void this.endClass(k);
  }
}
