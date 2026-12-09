// The auction's rules, apart from the store so that they can be tested.

/** One auction at a time, in one room. */
export const ROOM = 'live-auction';
export const AUCTIONEER_IDENTITY = 'auctioneer';

export type Bid = { amount: number; bidder: string; name: string; at: number };

export type Lot = {
  item: string;
  /** Whole currency units. */
  startPrice: number;
  increment: number;
  status: 'open' | 'sold' | 'unsold';
  high: Bid | null;
  bids: number;
};

/**
 * What the server announces to the room after every change, with the topic
 * "auction". `seq` goes up by one each time, so a page can tell that it
 * missed a message and load the state again.
 */
export type AuctionState = { seq: number; lot: Lot | null };

export type BidResult = { ok: true; state: AuctionState } | { ok: false; reason: 'no_open_lot' | 'too_low'; minimum?: number };

export const MAX_AMOUNT = 1_000_000_000;

/** The lowest bid the lot accepts now. */
export function minimumBid(lot: Lot): number {
  return lot.high ? lot.high.amount + lot.increment : lot.startPrice;
}

/** Checks a bid against the lot and returns the lot after it, or why it was refused. */
export function applyBid(lot: Lot | null, bid: Bid): { ok: true; lot: Lot } | { ok: false; reason: 'no_open_lot' | 'too_low'; minimum?: number } {
  if (!lot || lot.status !== 'open') return { ok: false, reason: 'no_open_lot' };
  const minimum = minimumBid(lot);
  if (bid.amount < minimum) return { ok: false, reason: 'too_low', minimum };
  return { ok: true, lot: { ...lot, high: bid, bids: lot.bids + 1 } };
}

/** A whole, positive amount, or null. */
export function amountOf(value: unknown): number | null {
  return Number.isSafeInteger(value) && (value as number) > 0 && (value as number) <= MAX_AMOUNT ? (value as number) : null;
}

/** The description of a lot as typed: one line, at most 120 characters. */
export function cleanItem(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
}

/** Reads an "auction" message, or null when it is not one. */
export function parseState(payload: string): AuctionState | null {
  try {
    const s = JSON.parse(payload) as AuctionState;
    return typeof s?.seq === 'number' && (s.lot === null || typeof s.lot === 'object') ? s : null;
  } catch {
    return null;
  }
}
