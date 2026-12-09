// Where calls, blocks, webhook event ids and rate-limit counters live. Two
// implementations: memory (one server process: `npm run dev`, the container) and
// Upstash Redis (Vercel, where every request may run in a new instance).
//
// In your application this is the part of your backend that rings the other
// person. Most apps already have a way to reach a user's phone or browser
// (push notifications, a WebSocket); the page here asks once a second.

export type CallState = 'ringing' | 'active' | 'ended';

/** Why a call ended. */
export type EndReason =
  | 'canceled' // the caller hung up while it rang
  | 'declined' // the person called said no
  | 'missed' // nobody answered in time
  | 'hung_up' // one of the two ended the call
  | 'lost' // one of the two closed the page or lost the connection
  | 'reported' // one of the two reported the other
  | 'moderation'; // moderation flagged one of the two

export type Call = {
  /** Also the name of the room: a new one for every call. */
  id: string;
  caller: string;
  callee: string;
  state: CallState;
  reason?: EndReason;
  /** Who ended it, when one of the two did. */
  endedBy?: string;
  /** Milliseconds since the epoch. */
  created: number;
  /** When each of the two last asked about the call. */
  callerSeen: number;
  calleeSeen: number;
};

export type StartResult = { ok: true; call: Call } | { ok: false; reason: 'busy' | 'blocked' };

export interface Store {
  /**
   * Starts ringing `callee`, unless one of the two is already in a call that
   * is not over, or one blocked the other. Atomic: two people calling each
   * other at the same moment get one call, not two.
   */
  start(caller: string, callee: string): Promise<StartResult>;
  /**
   * The user's latest call (also for a while after it ended, so that the page
   * can say why), and a note that the user is still there.
   */
  poll(userId: string): Promise<Call | null>;
  get(id: string): Promise<Call | null>;
  /** The person called answers. Null unless the call was ringing for them. */
  accept(id: string, userId: string): Promise<Call | null>;
  /** Ends the call, unless it has ended already. Returns it as it is now. */
  end(id: string, reason: EndReason, by: string | null): Promise<Call | null>;
  /** Keeps `blocker` and `blocked` from calling each other. */
  block(blocker: string, blocked: string, seconds: number): Promise<void>;
  /** True the first time a key is seen within `seconds`: for webhook event ids. */
  once(key: string, seconds: number): Promise<boolean>;
  /** Forgets a key of `once`, so that the next delivery is handled again. */
  forget(key: string): Promise<void>;
  /** Counts one request for `key` in a fixed window. False when over the limit. */
  hit(key: string, limit: number, windowSeconds: number): Promise<boolean>;
}

/** How long a call rings before it counts as missed. */
export const RING_SECONDS = 30;
/** A person in a call who has not asked about it for this long has left. */
export const GONE_SECONDS = 20;
/** How long a call is kept, so that it can still be reported after it ended. */
export const KEEP_SECONDS = 2 * 3600;

/** The start of room names when ROOM_PREFIX is not set. */
export const DEFAULT_PREFIX = 'call';

/** A new call id, which is also the name of its room: the prefix and a UUID. */
export function newCallId(prefix: string = DEFAULT_PREFIX): string {
  return `${prefix}-${crypto.randomUUID()}`;
}

/** A call id as newCallId makes them, with any prefix. */
export function isCallId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z0-9][a-z0-9-]{0,39}-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);
}

export function peerOf(call: Call, userId: string): string | null {
  if (call.caller === userId) return call.callee;
  if (call.callee === userId) return call.caller;
  return null;
}

/**
 * Whether a call that says it rings or is active should end now, and why:
 * nobody answered, or one of the two stopped asking (closed the page). The
 * stores call this whenever they read a call, so no timer is needed.
 */
export function expiry(call: Call, now: number): EndReason | null {
  if (call.state === 'ended') return null;
  if (call.state === 'ringing') {
    if (now - call.created > RING_SECONDS * 1000) return 'missed';
    if (now - call.callerSeen > GONE_SECONDS * 1000) return 'canceled';
    return null;
  }
  if (now - call.callerSeen > GONE_SECONDS * 1000 || now - call.calleeSeen > GONE_SECONDS * 1000) return 'lost';
  return null;
}
