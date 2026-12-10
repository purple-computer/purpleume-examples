// What the pages are told. Used by the Route Handlers and, as types, by the pages.

import { JOIN_EARLY_MS } from './rules.js';
import { holdsSlot } from './store.js';
import type { Booking, BookingStatus, SlotWithBooking } from './store.js';

/** A slot as a client sees it: free ones only. */
export type PublicSlot = { id: string; start: number; end: number; price: number; currency: string };

/** A slot as the consultant sees it, with its booking. */
export type ConsultantSlot = PublicSlot & {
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
  /** The server's clock, so that the page can count down correctly. */
  now: number;
};

export function publicSlots(slots: SlotWithBooking[], currency: string, now: number): PublicSlot[] {
  return slots
    .filter(({ slot, booking }) => slot.start > now && !holdsSlot(booking, now))
    .map(({ slot }) => ({ id: slot.id, start: slot.start, end: slot.end, price: slot.price, currency }));
}

export function consultantSlots(slots: SlotWithBooking[], currency: string, now: number): ConsultantSlot[] {
  return slots.map(({ slot, booking }) => ({
    id: slot.id,
    start: slot.start,
    end: slot.end,
    price: slot.price,
    currency,
    booking: booking && holdsSlot(booking, now) ? { id: booking.id, status: booking.status, clientName: booking.clientName } : null,
  }));
}

export function bookingView(b: Booking, role: 'consultant' | 'client', now: number): BookingView {
  return {
    id: b.id,
    status: b.status,
    start: b.start,
    end: b.end,
    joinFrom: b.start - JOIN_EARLY_MS,
    clientName: b.clientName,
    checkoutUrl: role === 'client' && b.status === 'pending' && b.holdUntil > now ? b.checkoutUrl : null,
    now,
  };
}
