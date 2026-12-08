// The raised hands of a room, kept the same way on every page.
//
// No SDK import: index.html feeds it the `message` events of the room, and the
// tests feed it plain objects. A hand message is JSON on the topic "hand":
//
//   {"up": true}               I raise my hand
//   {"up": false}              I lower my hand
//   {"lower": "<identity>"}    a host lowers someone's hand
//   {"lowerAll": true}         a host lowers every hand
//   {"hello": true}            I just arrived: whoever has a hand up, tell me
//   {"up": true, "since": n}   the answer to hello, sent to the newcomer only

export const TOPIC = 'hand';

/** Hosts are identities the token server made with the host passcode. */
export function isHost(identity) {
  return typeof identity === 'string' && identity.startsWith('host-');
}

const DAY_MS = 86_400_000;

/** The message as one of the shapes above, or null for anything else. */
export function parseHand(payload) {
  let m;
  try {
    m = JSON.parse(payload);
  } catch {
    return null;
  }
  if (!m || typeof m !== 'object') return null;
  if (m.up === true) return Number.isFinite(m.since) ? { up: true, since: m.since } : { up: true };
  if (m.up === false) return { up: false };
  if (typeof m.lower === 'string' && m.lower.length <= 128) return { lower: m.lower };
  if (m.lowerAll === true) return { lowerAll: true };
  if (m.hello === true) return { hello: true };
  return null;
}

export class HandQueue {
  /** identity -> when the hand went up (milliseconds since the epoch) */
  #raised = new Map();

  raise(identity, at) {
    if (!this.#raised.has(identity)) this.#raised.set(identity, at);
  }

  lower(identity) {
    return this.#raised.delete(identity);
  }

  clear() {
    this.#raised.clear();
  }

  has(identity) {
    return this.#raised.has(identity);
  }

  since(identity) {
    return this.#raised.get(identity);
  }

  /** Raised hands, first raised first: [{ identity, at }]. */
  list() {
    return [...this.#raised]
      .map(([identity, at]) => ({ identity, at }))
      .sort((a, b) => a.at - b.at || (a.identity < b.identity ? -1 : 1));
  }

  /**
   * Applies one `message` event of the room. Returns what happened, for the
   * page to redraw or answer: null, or { kind: 'raised' | 'lowered' |
   * 'cleared' | 'hello', identity }.
   */
  apply({ topic, payload, from, sentAt }) {
    if (topic !== TOPIC) return null;
    const m = parseHand(payload);
    if (!m) return null;
    // Your server sends without `from`; hosts are told apart by identity.
    // A participant can send anything on any topic, so these checks are the
    // only thing that keeps guests from lowering other people's hands.
    const sender = from?.identity;
    const authority = !from || isHost(sender);

    if (m.up === true && sender) {
      // An answer to hello carries the time the hand went up. Take it only
      // when it is plausible, so nobody can jump the queue by a day.
      const at = m.since !== undefined && m.since <= sentAt && m.since > sentAt - DAY_MS ? m.since : sentAt;
      if (this.has(sender)) return null;
      this.raise(sender, at);
      return { kind: 'raised', identity: sender };
    }
    if (m.up === false && sender) {
      return this.lower(sender) ? { kind: 'lowered', identity: sender } : null;
    }
    if (m.lower !== undefined && authority) {
      // Always reported, so that the page of the person concerned resets its
      // button even when it had not seen the hand go up.
      this.lower(m.lower);
      return { kind: 'lowered', identity: m.lower };
    }
    if (m.lowerAll && authority) {
      this.clear();
      return { kind: 'cleared' };
    }
    if (m.hello && sender) return { kind: 'hello', identity: sender };
    return null;
  }
}
