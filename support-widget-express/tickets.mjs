// The queue of visitors, in this process's memory. Empty again when the server
// restarts, and not shared between processes: run one instance (see the README).
//
// A ticket is one visitor's call:
//   { id, keyHash, name, page, origin, state, createdAt, agent, agentName }
// state is "waiting" until an agent answers, then "accepted", then "ended".

/** A waiting visitor whose widget has not asked for this long has left. */
export const WAIT_SECONDS = 30;
/** How long an answered call is kept, so that both sides can reconnect. */
export const CALL_SECONDS = 2 * 3600;
/** How long an ended call is remembered, so that the widget learns it ended. */
export const ENDED_SECONDS = 600;
/** At most this many people wait at once; the next ones are told to try later. */
export const MAX_WAITING = 50;

export function roomOf(ticketId) {
  return `support-${ticketId}`;
}

export class Tickets {
  #tickets = new Map(); // id -> { ticket, until }

  constructor(now = Date.now) {
    this.now = now;
  }

  /** Puts a visitor in the queue. False when the queue is full. */
  create(ticket) {
    this.sweep();
    if (this.waiting().length >= MAX_WAITING) return false;
    this.#tickets.set(ticket.id, { ticket: { ...ticket, state: 'waiting', agent: '', agentName: '' }, until: this.now() + WAIT_SECONDS * 1000 });
    return true;
  }

  get(id) {
    const e = this.#live(id);
    return e ? { ...e.ticket } : null;
  }

  /** The visitor's widget is still there: a waiting ticket lives on. */
  touch(id) {
    const e = this.#live(id);
    if (!e) return null;
    if (e.ticket.state === 'waiting') e.until = this.now() + WAIT_SECONDS * 1000;
    return { ...e.ticket };
  }

  /** Waiting tickets, oldest first. */
  waiting() {
    const out = [];
    for (const id of this.#tickets.keys()) {
      const e = this.#live(id);
      if (e?.ticket.state === 'waiting') out.push({ ...e.ticket });
    }
    return out.sort((a, b) => a.createdAt - b.createdAt);
  }

  /**
   * Gives a waiting ticket to an agent. Null when it was not waiting (someone
   * else answered, or the visitor left). One process runs one request at a
   * time, so two agents cannot both get it.
   */
  accept(id, agent, agentName) {
    const e = this.#live(id);
    if (!e || e.ticket.state !== 'waiting') return null;
    e.ticket = { ...e.ticket, state: 'accepted', agent, agentName };
    e.until = this.now() + CALL_SECONDS * 1000;
    return { ...e.ticket };
  }

  /** Marks the ticket ended. Returns the ticket as it was before. */
  end(id) {
    const e = this.#live(id);
    if (!e) return null;
    const before = { ...e.ticket };
    e.ticket = { ...e.ticket, state: 'ended' };
    e.until = this.now() + ENDED_SECONDS * 1000;
    return before;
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

  /** Forgets what has expired, so that memory does not grow. */
  sweep() {
    const now = this.now();
    for (const [k, v] of this.#tickets) if (v.until <= now) this.#tickets.delete(k);
  }
}
