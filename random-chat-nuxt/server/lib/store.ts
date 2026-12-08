// Where the waiting queue, the current calls, bans and rate-limit counters
// live. Two implementations: memory (one server process: `npm run dev`, or the
// Node.js server in the Docker image) and Upstash Redis (Vercel, where every
// request may run in a new instance).

export type MatchResult =
  | { status: 'waiting' }
  | { status: 'matched'; room: string; peer: string }
  | { status: 'banned' };

/** The call a user is in, as the server set it up. */
export type Call = {
  room: string;
  peer: string;
  /** The peer's IP address, to ban it with them. Empty when unknown. */
  peerIp: string;
  /** This user's own IP address. Empty when unknown. */
  ip: string;
};

export interface Store {
  /**
   * Pairs the user with someone waiting, or puts them in the queue. Called
   * again and again while waiting (each call also says the user is still
   * there). Two people who just talked are not paired again for a while.
   */
  match(id: string, ip: string): Promise<MatchResult>;
  /** Takes the user out of the queue and out of their match. */
  leave(id: string): Promise<void>;
  /** The call the user was last matched into, for a while after it ends. */
  call(id: string): Promise<Call | null>;
  /** Keeps an identity, and an IP address when known, out of matching. */
  ban(id: string, ip: string, seconds: number): Promise<void>;
  /**
   * Counts one request for `key` in a fixed window. False when the request is
   * over the limit.
   */
  hit(key: string, limit: number, windowSeconds: number): Promise<boolean>;
}

/** A waiting user who has not asked for 15 seconds has left. */
export const WAITING_TTL_SECONDS = 15;
/** Two people who were paired are not paired again for this long. */
export const RECENT_SECONDS = 300;
/** How long a call is remembered, so that it can still be reported. */
export const CALL_SECONDS = 2 * 3600;
/** How many people in the queue are looked at for one match. */
export const SCAN = 50;

export function newRoomName(): string {
  return `random-${crypto.randomUUID()}`;
}
