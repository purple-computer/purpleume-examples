// The rules of a paid reading, without any I/O, so that they can be tested:
// who was in the room when (from purpleUMe's participant webhooks), how many
// minutes that makes, and what to do with a reading next.

/** The two identities of a reading's room. The server sets them in the token. */
export type Role = 'reader' | 'client';

/**
 * One connection of one participant, as the webhooks told it. A participant
 * who reconnects gets a new `sid`, so one person can have several.
 *
 * Every field is set by one kind of event only, so events can arrive in any
 * order and twice without one undoing another.
 */
export type Presence = {
  sid: string;
  identity: string;
  /** From `participant.joined`: its `created`, in milliseconds. */
  joinedAt?: number;
  /** From `participant.left`: its `created`, in milliseconds. */
  leftAt?: number;
  /**
   * From `participant.left`: `created` minus `durationSeconds`. Used as the
   * join time while `participant.joined` has not arrived (deliveries are not
   * ordered, and one can be late).
   */
  joinedHint?: number;
};

/** The part of a `participant.joined` or `participant.left` event that counts here. */
export type PresenceEvent = {
  type: 'participant.joined' | 'participant.left';
  /** Unix seconds, as in the event envelope. */
  created: number;
  sid: string;
  identity: string;
  /** On `participant.left`. */
  durationSeconds?: number;
};

/** The fields one event sets. Applying the same event twice sets the same values. */
export function presenceUpdate(e: PresenceEvent): Presence {
  const at = e.created * 1000;
  if (e.type === 'participant.joined') return { sid: e.sid, identity: e.identity, joinedAt: at };
  const update: Presence = { sid: e.sid, identity: e.identity, leftAt: at };
  if (typeof e.durationSeconds === 'number' && e.durationSeconds >= 0) update.joinedHint = at - Math.round(e.durationSeconds * 1000);
  return update;
}

/** Merges an update into what is known about a connection. */
export function mergePresence(known: Presence | undefined, update: Presence): Presence {
  return { ...known, ...update };
}

type Interval = [number, number];

/**
 * The times `role` was in the room, until `cut`, merged: two connections of
 * the same person at once (a second tab, a reconnect) count once. A
 * connection that has not left yet counts until `cut`.
 */
export function presentIntervals(presences: Presence[], role: Role, cut: number): Interval[] {
  const raw: Interval[] = [];
  for (const p of presences) {
    if (p.identity !== role) continue;
    const start = p.joinedAt ?? p.joinedHint;
    if (start === undefined) continue;
    const end = Math.min(p.leftAt ?? cut, cut);
    if (end > start) raw.push([start, end]);
  }
  raw.sort((a, b) => a[0] - b[0]);
  const merged: Interval[] = [];
  for (const [s, e] of raw) {
    const last = merged[merged.length - 1];
    if (last && s <= last[1]) last[1] = Math.max(last[1], e);
    else merged.push([s, e]);
  }
  return merged;
}

/** Seconds during which the reader and the client were both in the room, until `cut`. */
export function togetherSeconds(presences: Presence[], cut: number): number {
  const a = presentIntervals(presences, 'reader', cut);
  const b = presentIntervals(presences, 'client', cut);
  let ms = 0;
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    const start = Math.max(a[i][0], b[j][0]);
    const end = Math.min(a[i][1], b[j][1]);
    if (end > start) ms += end - start;
    if (a[i][1] < b[j][1]) i++;
    else j++;
  }
  return Math.floor(ms / 1000);
}

/** True when every connection that joined has also left. */
export function everyoneLeft(presences: Presence[]): boolean {
  return presences.length > 0 && presences.every((p) => p.leftAt !== undefined);
}

/**
 * The first seconds together are free: time to say hello and check that the
 * picture and sound work. A reading shorter than this costs nothing.
 */
export const FREE_SECONDS = 30;

/**
 * The minutes to charge for `seconds` together: every minute that was
 * started, once past FREE_SECONDS, and never more than the client authorized.
 *
 *   0-29 s -> 0, 30-60 s -> 1, 61-120 s -> 2, ...
 */
export function billableMinutes(seconds: number, maxMinutes: number): number {
  if (!Number.isFinite(seconds) || seconds < FREE_SECONDS) return 0;
  return Math.min(Math.ceil(seconds / 60), maxMinutes);
}

/** In the smallest unit of the currency (cents). */
export function amountFor(minutes: number, pricePerMinute: number): number {
  return minutes * pricePerMinute;
}

// ---- What happens to a reading next ----

/** A reading ends this long after the room emptied, unless someone comes back. */
export const EMPTY_END_MS = 2 * 60_000;
/** An authorized reading that nobody joined is released after this. */
export const NO_SHOW_MS = 60 * 60_000;
/** On top of the minutes bought: the longest a reading can stay open. */
export const OVERTIME_MS = 30 * 60_000;
/**
 * After a reading ends, the server waits this long for the last
 * `participant.left` events before it charges, unless they are all in. It
 * waits the same when no event has arrived yet.
 */
export const SETTLE_WAIT_MS = 60_000;

export type EndReason = 'limit' | 'empty' | 'no_show' | 'overtime' | 'ended_by_reader' | 'ended_by_client';

/** The part of a reading the rules look at. Times in milliseconds. */
export type ReadingState = {
  status: string;
  maxMinutes: number;
  pricePerMinute: number;
  authorizedAt: number | null;
  endedAt: number | null;
  /** Set when the charge was decided once: a retry charges the same. */
  billedMinutes: number | null;
};

export type Decision =
  | { kind: 'none' }
  /** End the reading now. `closeRoom`: disconnect whoever is still in it. */
  | { kind: 'end'; reason: EndReason; closeRoom: boolean }
  /** Charge `minutes` (0: release the authorization instead). */
  | { kind: 'settle'; minutes: number; amount: number };

/** What to do with an authorized reading now. Other readings: nothing. */
export function decide(r: ReadingState, presences: Presence[], now: number): Decision {
  if (r.status !== 'authorized' || r.authorizedAt === null) return { kind: 'none' };

  if (r.endedAt === null) {
    if (togetherSeconds(presences, now) >= r.maxMinutes * 60) return { kind: 'end', reason: 'limit', closeRoom: true };
    if (presences.length === 0) {
      return now - r.authorizedAt >= NO_SHOW_MS ? { kind: 'end', reason: 'no_show', closeRoom: false } : { kind: 'none' };
    }
    if (everyoneLeft(presences) && now - Math.max(...presences.map((p) => p.leftAt!)) >= EMPTY_END_MS) {
      return { kind: 'end', reason: 'empty', closeRoom: false };
    }
    if (now - r.authorizedAt >= r.maxMinutes * 60_000 + OVERTIME_MS) return { kind: 'end', reason: 'overtime', closeRoom: true };
    return { kind: 'none' };
  }

  // Wait for the last participant.left events, and also when no event has
  // arrived at all: a reading ended before its first participant.joined was
  // delivered would otherwise be settled at 0.
  if (!everyoneLeft(presences) && now - r.endedAt < SETTLE_WAIT_MS) return { kind: 'none' };
  // Nothing after the end counts: the room was closed then, and no new token
  // is given for an ended reading.
  const minutes = r.billedMinutes ?? billableMinutes(togetherSeconds(presences, r.endedAt), r.maxMinutes);
  return { kind: 'settle', minutes, amount: amountFor(minutes, r.pricePerMinute) };
}

// ---- Settings ----

/** The longest reading a client can buy at once, in minutes. */
export const MINUTE_CHOICES = [10, 20, 30] as const;

/**
 * PRICE_PER_MINUTE: an integer in the smallest unit of the currency (cents
 * for usd, yen for jpy). Returns the price or an error message.
 */
export function parsePrice(value: string | undefined): number | string {
  if (!value) return 'Set PRICE_PER_MINUTE (see .env.example).';
  const n = Number(value);
  if (!/^\d+$/.test(value.trim()) || !Number.isSafeInteger(n) || n < 1 || n > 100_000) {
    return 'PRICE_PER_MINUTE must be a whole number from 1 to 100000, in the smallest unit of the currency (cents).';
  }
  return n;
}

/** Whether a participant of this reading may get a token now. */
export function joinDecision(r: { status: string; endedAt: number | null }): 'ok' | 'not_authorized' | 'ended' {
  if (r.status === 'pending' || r.status === 'expired') return 'not_authorized';
  if (r.status !== 'authorized' || r.endedAt !== null) return 'ended';
  return 'ok';
}
