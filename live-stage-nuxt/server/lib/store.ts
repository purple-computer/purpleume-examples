// Where the stage state lives: who raised a hand, who is on stage, and the
// rate-limit counters. Two implementations: memory (one process: `npm run dev`,
// `npm start`) and Upstash Redis (Vercel, where every request may run in a new
// instance).

export type ViewerState = 'audience' | 'raised' | 'stage';

export type Viewer = {
  /** The viewer's id from their cookie. Their identity in the room while they watch. */
  id: string;
  /** The name they typed, shown to the host and, on stage, to everyone. */
  name: string;
  state: ViewerState;
  /**
   * Their identity in the room while on stage. A new one for each turn on
   * stage, so that a token from an earlier turn cannot bring them back.
   */
  stageIdentity: string;
  /** When they raised their hand (ms), 0 when it is down. */
  raisedAt: number;
  /** When their page last asked the server anything (ms). */
  seen: number;
};

export type StageList = { hands: Viewer[]; stage: Viewer[] };

export type BringResult = { status: 'ok'; identity: string } | { status: 'not_raised' } | { status: 'full' };

export interface Store {
  /**
   * The viewer as stored, or a new one in the audience. Also notes that their
   * page is still open, and sets the name when one is given.
   */
  touch(id: string, name?: string): Promise<Viewer>;
  /** Raises or lowers the hand. A viewer on stage stays on stage. */
  setHand(id: string, raised: boolean): Promise<Viewer>;
  /**
   * Raised hands, oldest first, of viewers whose page asked within
   * HAND_TTL_SECONDS, and the viewers on stage.
   */
  list(): Promise<StageList>;
  /**
   * Moves a viewer whose hand is up to the stage, with `identity` as their
   * stage identity. Refused when the hand is not up (any more) or the stage
   * already has STAGE_MAX guests.
   */
  bring(id: string, identity: string): Promise<BringResult>;
  /** Back to the audience. Returns the stage identity they had, or null if they were not on stage. */
  sendBack(id: string): Promise<string | null>;
  /**
   * Counts one request for `key` in a fixed window. False when the request is
   * over the limit.
   */
  hit(key: string, limit: number, windowSeconds: number): Promise<boolean>;
}

/** A raised hand whose page has not asked for this long is dropped: they closed the page. */
export const HAND_TTL_SECONDS = 20;
/** How many viewers can be on stage at once, besides the host. */
export const STAGE_MAX = 3;
/** How long a viewer is remembered after their page last asked. */
export const VIEWER_TTL_SECONDS = 24 * 3600;
/** How many raised hands the host sees at most. */
export const HANDS_MAX = 50;

export function newStageIdentity(id: string): string {
  return `${id}.stage-${crypto.randomUUID().slice(0, 8)}`;
}
