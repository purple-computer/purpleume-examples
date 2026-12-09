// The rules of the service, without any I/O, so that they can be tested.

import type { Booking } from './store';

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
/** In the smallest unit of the currency (cents). Stripe's minimum for USD is 50. */
export const MIN_PRICE = 50;
export const MAX_PRICE = 100_000;
/** Slots can be published up to this far ahead. */
export const MAX_AHEAD_MS = 90 * 24 * 3600_000;

export type SlotInput = { start: number; minutes: number; price: number };

/** Checks a slot the coach wants to publish. Returns an error message, or null. */
export function slotError(input: SlotInput, now: number): string | null {
  const { start, minutes, price } = input;
  if (!Number.isSafeInteger(start) || start <= now) return 'The start must be in the future.';
  if (start > now + MAX_AHEAD_MS) return 'The start must be within 90 days.';
  if (!Number.isInteger(minutes) || minutes < MIN_MINUTES || minutes > MAX_MINUTES) return `The length must be ${MIN_MINUTES} to ${MAX_MINUTES} minutes.`;
  if (!Number.isInteger(price) || price < MIN_PRICE || price > MAX_PRICE) return 'The price must be from 0.50 to 1,000.00.';
  return null;
}

/** True when two slots share any time. */
export function overlaps(a: { start: number; end: number }, b: { start: number; end: number }): boolean {
  return a.start < b.end && b.start < a.end;
}

export type TokenDecision =
  | { ok: true; ttl: number }
  | { ok: false; status: 403 | 409; error: 'not_paid' | 'too_early' | 'ended' };

/**
 * Whether a participant of this booking may get a token now, and for how
 * long. Only a paid booking, only from JOIN_EARLY_MS before the start until
 * the end. The token never outlives the slot: whoever leaves after the end
 * cannot come back with it.
 */
export function tokenDecision(booking: Pick<Booking, 'status' | 'start' | 'end'>, now: number): TokenDecision {
  if (booking.status !== 'paid') return { ok: false, status: 403, error: 'not_paid' };
  if (now < booking.start - JOIN_EARLY_MS) return { ok: false, status: 403, error: 'too_early' };
  const left = Math.floor((booking.end - now) / 1000);
  if (left < MIN_TOKEN_TTL_SECONDS) return { ok: false, status: 409, error: 'ended' };
  return { ok: true, ttl: Math.min(TOKEN_TTL_SECONDS, left) };
}

/** True when the booking's room should be closed now. */
export function shouldClose(booking: Pick<Booking, 'status' | 'end' | 'closed'>, now: number): boolean {
  return booking.status === 'paid' && !booking.closed && booking.end <= now;
}

/** The longest private notes or summary, in characters. */
export const NOTES_MAX = 10_000;

export type NotesPatch = { private?: unknown; summary?: unknown };

/** Checks what the coach's page sends to save. Returns an error message, or null. */
export function notesError(patch: NotesPatch): string | null {
  const fields = [patch.private, patch.summary].filter((v) => v !== undefined);
  if (fields.length === 0) return 'Nothing to save.';
  for (const v of fields) {
    if (typeof v !== 'string') return 'Notes must be text.';
    if (v.length > NOTES_MAX) return `Notes can be at most ${NOTES_MAX.toLocaleString('en')} characters.`;
  }
  return null;
}
