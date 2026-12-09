// What the pages are told. Used by the Route Handlers and, as types, by the pages.

import { attendance } from './attendance';
import type { Attendance } from './attendance';
import { JOIN_EARLY_MS } from './rules';
import { holdsSlot } from './store';
import type { Booking, BookingStatus, Notes, Presence, SlotWithBooking } from './store';

/** A slot as a client sees it: free ones only. */
export type PublicSlot = { id: string; start: number; end: number; price: number; currency: string };

/** A slot as the coach sees it, with its booking. */
export type CoachSlot = PublicSlot & {
  booking: { id: string; status: BookingStatus; clientName: string } | null;
};

export type BookingView = {
  id: string;
  status: BookingStatus;
  start: number;
  end: number;
  /** Joining is allowed from then until `end`. */
  joinFrom: number;
  clientName: string;
  /** For a client whose payment is not finished: back to Stripe Checkout. */
  checkoutUrl: string | null;
  /** For the coach only: who came, from purpleUMe's webhooks. */
  attendance: Attendance | null;
  /**
   * For the client: the coach's summary, once the session has ended. The
   * coach's private notes are never part of this view.
   */
  summary: string | null;
  /** The server's clock, so that the page can count down correctly. */
  now: number;
};

export function publicSlots(slots: SlotWithBooking[], currency: string, now: number): PublicSlot[] {
  return slots
    .filter(({ slot, booking }) => slot.start > now && !holdsSlot(booking, now))
    .map(({ slot }) => ({ id: slot.id, start: slot.start, end: slot.end, price: slot.price, currency }));
}

export function coachSlots(slots: SlotWithBooking[], currency: string, now: number): CoachSlot[] {
  return slots.map(({ slot, booking }) => ({
    id: slot.id,
    start: slot.start,
    end: slot.end,
    price: slot.price,
    currency,
    booking: booking && holdsSlot(booking, now) ? { id: booking.id, status: booking.status, clientName: booking.clientName } : null,
  }));
}

export function bookingView(b: Booking, role: 'coach' | 'client', now: number, notes: Notes, presence: Presence[]): BookingView {
  return {
    id: b.id,
    status: b.status,
    start: b.start,
    end: b.end,
    joinFrom: b.start - JOIN_EARLY_MS,
    clientName: b.clientName,
    checkoutUrl: role === 'client' && b.status === 'pending' && b.holdUntil > now ? b.checkoutUrl : null,
    attendance: role === 'coach' && b.status === 'paid' ? attendance(presence, b, now) : null,
    summary: role === 'client' && now >= b.end && notes.summary.trim() ? notes.summary : null,
    now,
  };
}
