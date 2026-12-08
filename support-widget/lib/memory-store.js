import { CALL_SECONDS, ENDED_SECONDS, MAX_WAITING, WAIT_SECONDS, normalize } from './store.js';

/** The store in this process's memory. Empty again when the server restarts. */
export class MemoryStore {
  #tickets = new Map(); // id -> { ticket, until }
  #counters = new Map(); // key -> { count, until }
  #lastSweep = 0;

  constructor(now = Date.now) {
    this.now = now;
  }

  async create(ticket) {
    this.#sweep();
    if ((await this.waiting()).length >= MAX_WAITING) return false;
    const t = normalize({ ...ticket, state: 'waiting' });
    this.#tickets.set(t.id, { ticket: t, until: this.now() + WAIT_SECONDS * 1000 });
    return true;
  }

  async get(id) {
    const e = this.#live(id);
    return e ? { ...e.ticket } : null;
  }

  /** The visitor's widget is still there: a waiting ticket lives on. */
  async touch(id) {
    const e = this.#live(id);
    if (!e) return null;
    if (e.ticket.state === 'waiting') e.until = this.now() + WAIT_SECONDS * 1000;
    return { ...e.ticket };
  }

  /** Waiting tickets, oldest first. */
  async waiting() {
    const out = [];
    for (const id of this.#tickets.keys()) {
      const e = this.#live(id);
      if (e?.ticket.state === 'waiting') out.push({ ...e.ticket });
    }
    return out.sort((a, b) => a.createdAt - b.createdAt).slice(0, MAX_WAITING);
  }

  /** Gives a waiting ticket to an agent. Null when it was not waiting (someone else answered, or it left). */
  async accept(id, agent, agentName) {
    const e = this.#live(id);
    if (!e || e.ticket.state !== 'waiting') return null;
    e.ticket = { ...e.ticket, state: 'accepted', agent, agentName };
    e.until = this.now() + CALL_SECONDS * 1000;
    return { ...e.ticket };
  }

  async end(id) {
    const e = this.#live(id);
    if (!e) return null;
    const before = { ...e.ticket };
    e.ticket = { ...e.ticket, state: 'ended' };
    e.until = this.now() + ENDED_SECONDS * 1000;
    return before;
  }

  /** Counts one request for `key` in a fixed window. False when over the limit. */
  async hit(key, limit, windowSeconds) {
    const now = this.now();
    const c = this.#counters.get(key);
    if (!c || c.until <= now) {
      this.#counters.set(key, { count: 1, until: now + windowSeconds * 1000 });
      return true;
    }
    c.count++;
    return c.count <= limit;
  }

  #live(id) {
    const e = this.#tickets.get(id);
    if (!e) return null;
    if (e.until <= this.now()) {
      this.#tickets.delete(id);
      return null;
    }
    return e;
  }

  /** Forgets what has expired, once a minute, so that memory does not grow. */
  #sweep() {
    const now = this.now();
    if (now - this.#lastSweep < 60_000) return;
    this.#lastSweep = now;
    for (const [k, v] of this.#counters) if (v.until <= now) this.#counters.delete(k);
    for (const [k, v] of this.#tickets) if (v.until <= now) this.#tickets.delete(k);
  }
}
