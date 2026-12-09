// The raised hands of a room, kept the same way on every page.
//
// No SDK import: useHands feeds it the `message` events of the room, and the
// tests feed it plain objects. A hand message is JSON on the topic "hand":
//
//   {"up": true}               I raise my hand
//   {"up": false}              I lower my hand
//   {"lower": "<identity>"}    a host lowers someone's hand
//   {"lowerAll": true}         a host lowers every hand
//   {"hello": true}            I just arrived: whoever has a hand up, tell me
//   {"up": true, "since": n}   the answer to hello, sent to the newcomer only

export const TOPIC = 'hand';

/** A raised hand: who, and when it went up (milliseconds since the epoch). */
export interface Hand {
  readonly identity: string;
  readonly at: number;
}

export type HandMessage =
  | { up: true; since?: number }
  | { up: false }
  | { lower: string }
  | { lowerAll: true }
  | { hello: true };

/** The fields of a `message` event this file reads. */
export interface HandEvent {
  readonly topic?: string;
  readonly payload: string;
  readonly from?: { readonly identity: string };
  readonly sentAt: number;
}

export type HandAction =
  | { type: 'message'; event: HandEvent }
  | { type: 'raise'; identity: string; at: number }
  | { type: 'lower'; identity: string }
  | { type: 'clear' };

/** Hosts are identities the token server made with the host passcode. */
export function isHost(identity: string | undefined): boolean {
  return typeof identity === 'string' && identity.startsWith('host-');
}

const DAY_MS = 86_400_000;

/** The message as one of the shapes above, or null for anything else. */
export function parseHand(payload: string): HandMessage | null {
  let m: unknown;
  try {
    m = JSON.parse(payload);
  } catch {
    return null;
  }
  if (!m || typeof m !== 'object') return null;
  const o = m as Record<string, unknown>;
  if (o.up === true) return typeof o.since === 'number' && Number.isFinite(o.since) ? { up: true, since: o.since } : { up: true };
  if (o.up === false) return { up: false };
  if (typeof o.lower === 'string' && o.lower.length <= 128) return { lower: o.lower };
  if (o.lowerAll === true) return { lowerAll: true };
  if (o.hello === true) return { hello: true };
  return null;
}

function raise(hands: readonly Hand[], identity: string, at: number): readonly Hand[] {
  if (hands.some((h) => h.identity === identity)) return hands;
  // First raised first; the identity breaks ties, so every page agrees.
  return [...hands, { identity, at }].sort((a, b) => a.at - b.at || (a.identity < b.identity ? -1 : 1));
}

function lower(hands: readonly Hand[], identity: string): readonly Hand[] {
  return hands.some((h) => h.identity === identity) ? hands.filter((h) => h.identity !== identity) : hands;
}

/**
 * The reducer of useHands. It returns the same array when nothing changed,
 * so React skips the render.
 */
export function handsReducer(hands: readonly Hand[], action: HandAction): readonly Hand[] {
  switch (action.type) {
    case 'raise':
      return raise(hands, action.identity, action.at);
    case 'lower':
      return lower(hands, action.identity);
    case 'clear':
      return hands.length ? [] : hands;
    case 'message':
      return applyMessage(hands, action.event);
  }
}

function applyMessage(hands: readonly Hand[], { topic, payload, from, sentAt }: HandEvent): readonly Hand[] {
  if (topic !== TOPIC) return hands;
  const m = parseHand(payload);
  if (!m) return hands;
  // Your server sends without `from`; hosts are told apart by identity. A
  // participant can send anything on any topic, so this check is the only
  // thing that keeps guests from lowering other people's hands.
  const sender = from?.identity;
  const authority = !from || isHost(sender);

  if ('up' in m && m.up && sender) {
    // An answer to hello carries the time the hand went up. Take it only when
    // it is plausible, so nobody can jump the queue by a day.
    const at = m.since !== undefined && m.since <= sentAt && m.since > sentAt - DAY_MS ? m.since : sentAt;
    return raise(hands, sender, at);
  }
  if ('up' in m && !m.up && sender) return lower(hands, sender);
  if ('lower' in m && authority) return lower(hands, m.lower);
  if ('lowerAll' in m && authority) return hands.length ? [] : hands;
  return hands;
}
