// Slots, bookings and the rules of the service, in this process's memory.
// Lost on restart and not shared between processes: run one instance (see the
// README). Times are milliseconds since 1970 (UTC); prices are in cents.
import { randomUUID } from 'node:crypto';

/** People can join this long before the start, to check their camera. */
export const JOIN_EARLY_MS = 5 * 60_000;
/** A token is for joining: ten minutes, or less near the end of the slot. */
export const TOKEN_TTL_SECONDS = 600;
/** The shortest token purpleUMe accepts. */
export const MIN_TOKEN_TTL_SECONDS = 60;
/**
 * The Checkout Session expires after 30 minutes (the shortest Stripe allows).
 * The slot is held a minute longer, so nobody else can take it while the
 * first client can still pay.
 */
export const CHECKOUT_EXPIRES_SECONDS = 30 * 60;
export const HOLD_MS = (CHECKOUT_EXPIRES_SECONDS + 60) * 1000;
export const MIN_MINUTES = 15;
export const MAX_MINUTES = 120;
/** Stripe's minimum for USD is 50 cents. */
export const MIN_PRICE = 50;
export const MAX_PRICE = 100_000;
/** Slots can be published up to this far ahead. */
export const MAX_AHEAD_MS = 90 * 24 * 3600_000;

/** Checks a slot the consultant wants to publish. Returns an error message, or null. */
export function slotError({ start, minutes, price }, now) {
  if (!Number.isSafeInteger(start) || start <= now) return 'The start must be in the future.';
  if (start > now + MAX_AHEAD_MS) return 'The start must be within 90 days.';
  if (!Number.isInteger(minutes) || minutes < MIN_MINUTES || minutes > MAX_MINUTES) return `The length must be ${MIN_MINUTES} to ${MAX_MINUTES} minutes.`;
  if (!Number.isInteger(price) || price < MIN_PRICE || price > MAX_PRICE) return 'The price must be from 0.50 to 1,000.00.';
  return null;
}

/**
 * Whether a participant of this booking may get a token now, and for how
 * long. Only a paid booking, only from JOIN_EARLY_MS before the start until
 * the end. The token never outlives the slot: whoever leaves after the end
 * cannot come back with it.
 */
export function tokenDecision(booking, now) {
  if (booking.status !== 'paid') return { ok: false, status: 403, error: 'not_paid' };
  if (now < booking.start - JOIN_EARLY_MS) return { ok: false, status: 403, error: 'too_early' };
  const left = Math.floor((booking.end - now) / 1000);
  if (left < MIN_TOKEN_TTL_SECONDS) return { ok: false, status: 409, error: 'ended' };
  return { ok: true, ttl: Math.min(TOKEN_TTL_SECONDS, left) };
}

/** True when the booking keeps its slot from anybody else. */
export function holdsSlot(b, now) {
  return !!b && (b.status === 'paid' || (b.status === 'pending' && b.holdUntil > now));
}

/**
 * A booking: pending while the client is in Stripe Checkout and the slot is
 * held for them; paid when a verified Stripe webhook says so (nothing else
 * makes a booking paid); expired when the Checkout Session expired unpaid.
 */
export class Bookings {
  #slots = new Map();
  #bookings = new Map();
  #seen = new Map(); // Stripe event id -> remembered until

  /** Adds a slot, unless it overlaps another one. */
  addSlot({ start, minutes, price }) {
    const slot = { id: randomUUID(), start, end: start + minutes * 60_000, price, bookingId: null };
    for (const other of this.#slots.values()) if (slot.start < other.end && other.start < slot.end) return null;
    this.#slots.set(slot.id, slot);
    return { ...slot };
  }

  /** Removes a slot that nobody holds or paid for. */
  deleteSlot(id, now) {
    const slot = this.#slots.get(id);
    if (!slot) return 'missing';
    if (holdsSlot(this.#bookingOf(slot), now)) return 'booked';
    this.#slots.delete(id);
    return 'ok';
  }

  /** Slots that end after `from`, earliest first, with their booking. */
  slots(from) {
    return [...this.#slots.values()]
      .filter((s) => s.end > from)
      .sort((a, b) => a.start - b.start)
      .map((s) => ({ slot: { ...s }, booking: copy(this.#bookingOf(s)) }));
  }

  /** Holds a free slot for a new pending booking. Returns the booking, 'missing' or 'taken'. */
  hold(slotId, clientId, clientName, now) {
    const slot = this.#slots.get(slotId);
    if (!slot || slot.start <= now) return 'missing';
    if (holdsSlot(this.#bookingOf(slot), now)) return 'taken';
    const booking = {
      id: randomUUID(),
      slotId,
      start: slot.start,
      end: slot.end,
      price: slot.price,
      status: 'pending',
      clientId,
      clientName,
      holdUntil: now + HOLD_MS,
      checkoutSessionId: null,
      checkoutUrl: null,
      // A new room for each booking, made by the server.
      room: `consultation-${randomUUID()}`,
      closed: false,
    };
    this.#bookings.set(booking.id, booking);
    slot.bookingId = booking.id;
    return { ...booking };
  }

  setCheckout(bookingId, sessionId, url) {
    const b = this.#bookings.get(bookingId);
    if (b) Object.assign(b, { checkoutSessionId: sessionId, checkoutUrl: url });
  }

  booking(id) {
    return copy(this.#bookings.get(id));
  }

  /**
   * From the verified checkout.session.completed webhook only. Safe to call
   * twice. 'conflict' when someone else owns the slot by now (cannot happen
   * while the hold outlasts the Checkout Session; refund if it does).
   */
  markPaid(bookingId, sessionId, now) {
    const b = this.#bookings.get(bookingId);
    if (!b || !sessionId || b.checkoutSessionId !== sessionId) return 'missing';
    if (b.status === 'paid') return 'already';
    const slot = this.#slots.get(b.slotId);
    const owner = slot && this.#bookingOf(slot);
    if (!slot || (owner && owner.id !== b.id && holdsSlot(owner, now))) return 'conflict';
    b.status = 'paid';
    slot.bookingId = b.id;
    return 'paid';
  }

  /** A pending booking whose Checkout Session expired (or was never created: null): the slot is free again. */
  release(bookingId, sessionId) {
    const b = this.#bookings.get(bookingId);
    if (!b || b.status !== 'pending' || b.checkoutSessionId !== sessionId) return;
    b.status = 'expired';
    const slot = this.#slots.get(b.slotId);
    if (slot?.bookingId === b.id) slot.bookingId = null;
  }

  /** Paid bookings that have ended and whose room is not closed yet. */
  dueToClose(now) {
    return [...this.#bookings.values()].filter((b) => b.status === 'paid' && !b.closed && b.end <= now).map(copy);
  }

  markClosed(bookingId) {
    const b = this.#bookings.get(bookingId);
    if (b) b.closed = true;
  }

  /** Remembers a Stripe event id for a week. True when it was new. */
  firstTime(eventId, now) {
    for (const [k, until] of this.#seen) if (until <= now) this.#seen.delete(k);
    if (this.#seen.has(eventId)) return false;
    this.#seen.set(eventId, now + 7 * 24 * 3600_000);
    return true;
  }

  forget(eventId) {
    this.#seen.delete(eventId);
  }

  #bookingOf(slot) {
    return slot.bookingId ? (this.#bookings.get(slot.bookingId) ?? null) : null;
  }
}

function copy(b) {
  return b ? { ...b } : null;
}

// ---- What the pages are told ----

/** Free slots, as a client sees them. */
export function publicSlots(slots, currency, now) {
  return slots
    .filter(({ slot, booking }) => slot.start > now && !holdsSlot(booking, now))
    .map(({ slot }) => ({ id: slot.id, start: slot.start, end: slot.end, price: slot.price, currency }));
}

/** Every slot with its booking, as the consultant sees them. */
export function consultantSlots(slots, currency, now) {
  return slots.map(({ slot, booking }) => ({
    id: slot.id,
    start: slot.start,
    end: slot.end,
    price: slot.price,
    currency,
    booking: booking && holdsSlot(booking, now) ? { id: booking.id, status: booking.status, clientName: booking.clientName } : null,
  }));
}

export function bookingView(b, role, now) {
  return {
    id: b.id,
    status: b.status,
    start: b.start,
    end: b.end,
    joinFrom: b.start - JOIN_EARLY_MS,
    clientName: b.clientName,
    // For a client whose payment is not finished: back to Stripe Checkout.
    checkoutUrl: role === 'client' && b.status === 'pending' && b.holdUntil > now ? b.checkoutUrl : null,
    // The server's clock, so that the page can count down correctly.
    now,
  };
}
