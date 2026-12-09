// Where slots, bookings, session notes, attendance, processed webhook events
// and rate-limit counters live.
// Two implementations: memory (one process: `npm run dev`, `npm start`) and
// Upstash Redis (Vercel, where every request may run in a new instance).

/** A time the coach offers. Times are milliseconds since 1970 (UTC). */
export type Slot = {
  id: string;
  start: number;
  end: number;
  /** In cents. */
  price: number;
  /** The booking that holds or owns the slot, if any. */
  bookingId: string | null;
};

/**
 * pending: the client is in Stripe Checkout and the slot is held for them.
 * paid: Stripe said so in a verified webhook. Nothing else makes a booking paid.
 * expired: the Checkout Session expired without payment; the slot is free again.
 */
export type BookingStatus = 'pending' | 'paid' | 'expired';

export type Booking = {
  id: string;
  slotId: string;
  start: number;
  end: number;
  price: number;
  status: BookingStatus;
  /** The random id in the client's cookie. */
  clientId: string;
  /** Shown to the coach. Typed by the client. */
  clientName: string;
  /** A pending booking holds its slot until then. */
  holdUntil: number;
  checkoutSessionId: string | null;
  checkoutUrl: string | null;
  /** The room of this booking, made by the server. */
  room: string;
  /** True once the room was closed after the end. */
  closed: boolean;
};

/** What the coach writes about one booking. */
export type Notes = {
  /** The coach's own notes. Never sent to the client. */
  private: string;
  /** For the client: shown on their booking page once the session has ended. */
  summary: string;
  /** 0 when nothing was saved yet. */
  updatedAt: number;
};

/** One participant.joined or participant.left from purpleUMe's webhook. */
export type Presence = {
  who: 'coach' | 'client';
  kind: 'joined' | 'left';
  /** The connection: a reconnect is a new sid with the same identity. */
  sid: string;
  /** Milliseconds, from the event's `created`. */
  at: number;
};

export type SlotWithBooking = { slot: Slot; booking: Booking | null };

export type HoldResult = 'ok' | 'taken' | 'missing';
export type PaidResult = 'paid' | 'already' | 'conflict' | 'missing';

export interface Store {
  /** Adds a slot, unless it overlaps another one. */
  addSlot(slot: Slot): Promise<'ok' | 'overlap'>;
  /** Removes a slot that nobody holds or paid for. */
  deleteSlot(id: string, now: number): Promise<'ok' | 'booked' | 'missing'>;
  /** Slots that end after `from`, earliest first, with their booking. */
  slots(from: number): Promise<SlotWithBooking[]>;
  /**
   * Saves a new pending booking and gives it the slot, in one step, unless
   * another booking is paid or still held for the slot.
   */
  hold(booking: Booking, now: number): Promise<HoldResult>;
  setCheckout(bookingId: string, sessionId: string, url: string): Promise<void>;
  booking(id: string): Promise<Booking | null>;
  /**
   * Called from the verified `checkout.session.completed` webhook only. Safe
   * to call twice. `conflict` when someone else owns the slot by now (cannot
   * happen while the hold outlasts the Checkout Session; refund if it does).
   */
  markPaid(bookingId: string, sessionId: string, now: number): Promise<PaidResult>;
  /**
   * A pending booking whose Checkout Session expired (or could not be
   * created: `sessionId` null): the slot is free again.
   */
  release(bookingId: string, sessionId: string | null): Promise<void>;
  /** Paid bookings that have ended and whose room is not closed yet. */
  dueToClose(now: number): Promise<Booking[]>;
  markClosed(bookingId: string): Promise<void>;
  notes(bookingId: string): Promise<Notes>;
  /** Saves what is given and leaves the other field as it is. */
  saveNotes(bookingId: string, patch: Partial<Pick<Notes, 'private' | 'summary'>>, now: number): Promise<void>;
  /** Adds one arrival or departure. Kept as long as the booking. */
  addPresence(bookingId: string, presence: Presence): Promise<void>;
  /** Every arrival and departure of the booking, in the order they arrived. */
  presence(bookingId: string): Promise<Presence[]>;
  /** True when `key` was remembered and has not expired. */
  seen(key: string): Promise<boolean>;
  remember(key: string, seconds: number): Promise<void>;
  /**
   * Counts one request for `key` in a fixed window. False when the request is
   * over the limit.
   */
  hit(key: string, limit: number, windowSeconds: number): Promise<boolean>;
}

/** True when the booking keeps its slot from anybody else. */
export function holdsSlot(b: Booking | null, now: number): boolean {
  return !!b && (b.status === 'paid' || (b.status === 'pending' && b.holdUntil > now));
}

export function newId(): string {
  return crypto.randomUUID();
}

/** The booking's room. Named after the booking, so that a webhook event leads back to it. */
export function roomOf(bookingId: string): string {
  return `coaching-${bookingId}`;
}

/** The booking id in a room name made by roomOf, or null. */
export function bookingOfRoom(room: string): string | null {
  const m = /^coaching-([0-9a-f-]{36})$/.exec(room);
  return m ? m[1] : null;
}
