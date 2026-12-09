import { helpedFrom } from './queue';
import type { Entry, Helped, Store } from './queue';

/** The queue in this process's memory: lost on restart, not shared between processes. */
export class MemoryStore implements Store {
  private entries = new Map<string, Entry>();
  private line: string[] = [];
  private currentId: string | null = null;
  private done: Helped[] = [];

  async add(entry: Entry): Promise<void> {
    this.entries.set(entry.id, { ...entry });
    this.line.push(entry.id);
  }
  async get(id: string): Promise<Entry | null> {
    const e = this.entries.get(id);
    return e ? { ...e } : null;
  }
  async position(id: string): Promise<number> {
    return this.line.indexOf(id) + 1;
  }
  async waiting(): Promise<Entry[]> {
    return this.line.map((id) => ({ ...this.entries.get(id)! }));
  }
  async remove(id: string): Promise<void> {
    this.line = this.line.filter((x) => x !== id);
    if (this.currentId !== id) this.entries.delete(id);
  }
  async callNext(room: string, now: number): Promise<Entry | null> {
    const id = this.line.shift();
    if (!id) return null;
    const e = this.entries.get(id)!;
    Object.assign(e, { status: 'called', room, calledAt: now });
    this.currentId = id;
    return { ...e };
  }
  async current(): Promise<Entry | null> {
    return this.currentId ? this.get(this.currentId) : null;
  }
  async finishCurrent(now: number): Promise<Entry | null> {
    const e = await this.current();
    if (!e) return null;
    this.entries.delete(e.id);
    this.currentId = null;
    this.done = [helpedFrom(e, now), ...this.done].slice(0, 50);
    return e;
  }
  async helped(): Promise<Helped[]> {
    return [...this.done];
  }
}
