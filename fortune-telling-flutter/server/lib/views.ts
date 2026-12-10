// What the pages are told. Used by the Route Handlers and, as types, by the pages.

import { billableMinutes, togetherSeconds } from './billing.js';
import type { EndReason, Presence, Role } from './billing.js';
import type { Reading, ReadingStatus } from './store.js';

export type ReadingView = {
  id: string;
  status: ReadingStatus;
  clientName: string;
  maxMinutes: number;
  pricePerMinute: number;
  currency: string;
  /** Seconds the reader and the client were in the room together, as the webhooks told it so far. */
  togetherSeconds: number;
  /** The minutes those seconds come to so far. */
  minutesSoFar: number;
  ended: boolean;
  endReason: EndReason | null;
  /** Set once the charge is decided. */
  billedMinutes: number | null;
  /** What was charged, once charged. */
  amount: number | null;
  /** Who of the two is in the room now, as far as the webhooks told. */
  inRoom: Role[];
  /** For a client whose payment is not finished: back to Stripe Checkout. */
  checkoutUrl: string | null;
  now: number;
};

export function readingView(r: Reading, presences: Presence[], role: Role, now: number): ReadingView {
  const cut = r.endedAt ?? now;
  const seconds = togetherSeconds(presences, cut);
  const inRoom = (['reader', 'client'] as const).filter((who) => presences.some((p) => p.identity === who && p.leftAt === undefined && (p.joinedAt ?? 0) <= now));
  return {
    id: r.id,
    status: r.status,
    clientName: r.clientName,
    maxMinutes: r.maxMinutes,
    pricePerMinute: r.pricePerMinute,
    currency: r.currency,
    togetherSeconds: seconds,
    minutesSoFar: billableMinutes(seconds, r.maxMinutes),
    ended: r.endedAt !== null || (r.status !== 'pending' && r.status !== 'authorized'),
    endReason: r.endReason,
    billedMinutes: r.billedMinutes,
    amount: r.amount,
    inRoom: r.endedAt === null ? [...inRoom] : [],
    checkoutUrl: role === 'client' && r.status === 'pending' ? r.checkoutUrl : null,
    now,
  };
}

/** A reading in the reader's list. */
export type ReaderListItem = { id: string; status: ReadingStatus; clientName: string; maxMinutes: number; createdAt: number; ended: boolean; billedMinutes: number | null };

export function readerListItem(r: Reading): ReaderListItem {
  return {
    id: r.id,
    status: r.status,
    clientName: r.clientName,
    maxMinutes: r.maxMinutes,
    createdAt: r.createdAt,
    ended: r.endedAt !== null || (r.status !== 'pending' && r.status !== 'authorized'),
    billedMinutes: r.billedMinutes,
  };
}
