// What the webhook leaves for the console, and rate-limit counters. Two
// implementations: memory (one process: `npm run dev`, `npm start`) and
// Upstash Redis (Vercel, where every request may run in a new instance).

/** One event from the webhook, as the console shows it. */
export type FeedItem =
  | {
      kind: 'flagged';
      /** The event id (`evt_...`). */
      id: string;
      /** Unix milliseconds. */
      at: number;
      incidentId: string;
      room: string;
      identity: string;
      category: string;
      action: string;
      score: number;
    }
  | { kind: 'paused' | 'resumed'; id: string; at: number; reason: string; room: string | null; resumesAt: string | null };

/** The console keeps the newest this many. The incident list is the full record. */
export const FEED_SIZE = 100;

export interface Store {
  /** Adds an event to the feed, once per event id. False when it was there already. */
  addToFeed(item: FeedItem): Promise<boolean>;
  /** The feed, newest first. */
  feed(): Promise<FeedItem[]>;
  /**
   * Counts one request for `key` in a fixed window. False when the request is
   * over the limit.
   */
  hit(key: string, limit: number, windowSeconds: number): Promise<boolean>;
}
