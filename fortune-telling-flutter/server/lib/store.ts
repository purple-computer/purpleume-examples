// Where readings, presence from the webhooks, processed event ids and
// rate-limit counters live. Two implementations: memory (one process: `npm
// run dev`, `npm start`) and Upstash Redis (Vercel, where every request may
// run in a new instance).

import type { EndReason, Presence } from './billing.js';

/**
 * pending: the client is in Stripe Checkout.
 * authorized: Stripe holds the most the reading can cost on the client's
 *   card (a verified webhook said so). Nothing else makes a reading authorized.
 * settling: the charge is being sent to Stripe.
 * charged: the minutes were captured. released: nothing to charge, the hold
 *   was cancelled. expired: Checkout expired without payment.
 */
export type ReadingStatus = 'pending' | 'authorized' | 'settling' | 'charged' | 'released' | 'expired';

/** Times are milliseconds since 1970 (UTC). Amounts in the smallest unit of the currency. */
export type Reading = {
  id: string;
  /** The room of this reading, made by the server. */
  room: string;
  /** The random id in the client's session (see lib/app.ts). */
  clientId: string;
  /** Shown to the reader. Typed by the client. */
  clientName: string;
  maxMinutes: number;
  pricePerMinute: number;
  currency: string;
  status: ReadingStatus;
  createdAt: number;
  checkoutSessionId: string | null;
  checkoutUrl: string | null;
  paymentIntentId: string | null;
  authorizedAt: number | null;
  endedAt: number | null;
  endReason: EndReason | null;
  billedMinutes: number | null;
  /** What was captured, once charged. */
  amount: number | null;
};

export type AuthorizeResult = 'authorized' | 'already' | 'missing';

export interface Store {
  create(reading: Reading): Promise<void>;
  setCheckout(id: string, sessionId: string, url: string): Promise<void>;
  reading(id: string): Promise<Reading | null>;
  /** The newest readings, for the reader's page. */
  recent(limit: number): Promise<Reading[]>;
  /** Readings that are authorized or settling: the ones the sweep looks at. */
  active(): Promise<Reading[]>;
  /**
   * pending -> authorized, from the verified Stripe webhook only. Safe to
   * call twice.
   */
  authorize(id: string, paymentIntentId: string, now: number): Promise<AuthorizeResult>;
  /** pending -> expired, when its Checkout Session expired. */
  expire(id: string, sessionId: string): Promise<void>;
  /** Sets the end of an authorized reading, once. False when it had ended already. */
  end(id: string, reason: EndReason, now: number): Promise<boolean>;
  /**
   * authorized and ended -> settling, with the minutes to charge, in one
   * step: of two instances that try at once, one gets the reading, the other
   * null. A reading whose minutes were set before keeps them.
   */
  claimSettle(id: string, minutes: number): Promise<Reading | null>;
  /** settling -> charged or released. */
  settled(id: string, status: 'charged' | 'released', amount: number): Promise<void>;
  /** settling -> authorized again, so that the next sweep tries again. */
  settleFailed(id: string): Promise<void>;
  /** Merges one webhook's fields into a connection of the reading's room. */
  addPresence(readingId: string, update: Presence): Promise<void>;
  presences(readingId: string): Promise<Presence[]>;
  /** The reader's page says "I am here" every few seconds. */
  readerHeartbeat(until: number): Promise<void>;
  readerAvailableUntil(): Promise<number>;
  /** True when `key` was remembered and has not expired. */
  seen(key: string): Promise<boolean>;
  remember(key: string, seconds: number): Promise<void>;
  /**
   * Counts one request for `key` in a fixed window. False when the request is
   * over the limit.
   */
  hit(key: string, limit: number, windowSeconds: number): Promise<boolean>;
}

export function newId(): string {
  return crypto.randomUUID();
}

/** The room of a reading. The webhook finds the reading from the room name. */
export function roomOf(readingId: string): string {
  return `reading-${readingId}`;
}

export function readingIdOf(room: string): string | null {
  const m = /^reading-([0-9a-f-]{36})$/.exec(room);
  return m ? m[1] : null;
}
