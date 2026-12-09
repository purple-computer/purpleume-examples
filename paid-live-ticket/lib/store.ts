// Where the tickets live. Two implementations: memory (one process: `npm run
// dev`, `npm start`) and Upstash Redis (Vercel, where every request may run in
// a new instance).

/**
 * pending: Checkout is open, the seat is held until holdUntil.
 * paid: Stripe confirmed the payment (the webhook). The only status that gets a token.
 * expired: Checkout ended without a payment; the seat is free again.
 * refunded: the payment was refunded; the viewer was removed from the room.
 */
export type TicketStatus = 'pending' | 'paid' | 'expired' | 'refunded';

export type Ticket = {
  /** Random, unguessable. The ticket's page is /ticket/<id>: the link is the ticket. */
  id: string;
  /**
   * The viewer's identity in the room. Separate from the id, because everyone
   * in the room can see identities. One identity per ticket: a second device
   * that joins with the same ticket replaces the first.
   */
  identity: string;
  status: TicketStatus;
  /** Until when a pending ticket holds its seat (ms). */
  holdUntil: number;
  checkoutSessionId: string | null;
  /** The Stripe PaymentIntent, to find the ticket when the payment is refunded. */
  paymentIntent: string | null;
  createdAt: number;
};

export type ReserveResult = 'ok' | 'sold_out';
/** paid: newly paid. already: it was paid before. missing: no such ticket for this Checkout Session. */
export type PaidResult = 'paid' | 'already' | 'missing';

export interface Store {
  /**
   * Adds a pending ticket if fewer than `capacity` tickets are paid or held
   * (pending with holdUntil after `now`). Checked and added in one step, so
   * two buyers cannot take the last seat together.
   */
  reserve(ticket: Ticket, capacity: number, now: number): Promise<ReserveResult>;
  setCheckout(id: string, sessionId: string): Promise<void>;
  ticket(id: string): Promise<Ticket | null>;
  /**
   * Marks the ticket paid when its Checkout Session is `sessionId`. A pending
   * ticket whose hold ran out is also made paid: the buyer has paid.
   */
  markPaid(id: string, sessionId: string, paymentIntent: string | null): Promise<PaidResult>;
  /** Frees the seat of a pending ticket whose Checkout Session expired. */
  expire(id: string, sessionId: string): Promise<void>;
  /**
   * Marks the paid ticket of this PaymentIntent refunded. Returns it (also when
   * it was refunded before), or null when there is none.
   */
  refund(paymentIntent: string): Promise<Ticket | null>;
  /** Paid tickets, and pending ones still holding a seat. */
  counts(now: number): Promise<{ paid: number; held: number }>;
  /** True when `key` was remembered (a processed Stripe event). */
  seen(key: string): Promise<boolean>;
  remember(key: string, seconds: number): Promise<void>;
  /** Counts one request for `key` in a fixed window. False when over the limit. */
  hit(key: string, limit: number, windowSeconds: number): Promise<boolean>;
}

/** How long a pending ticket holds its seat: a little longer than the Checkout Session lasts. */
export const CHECKOUT_EXPIRES_SECONDS = 30 * 60;
export const HOLD_MS = (CHECKOUT_EXPIRES_SECONDS + 5 * 60) * 1000;

export function newTicket(now: number): Ticket {
  return {
    id: crypto.randomUUID(),
    identity: `viewer-${crypto.randomUUID().slice(0, 13)}`,
    status: 'pending',
    holdUntil: now + HOLD_MS,
    checkoutSessionId: null,
    paymentIntent: null,
    createdAt: now,
  };
}
