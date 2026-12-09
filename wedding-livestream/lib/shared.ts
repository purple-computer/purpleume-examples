// Shared by the server and the browser: no secrets here.

/** A guest book entry, as the server keeps it and sends it (topic "guestbook"). */
export interface Entry {
  id: string;
  /** The household, from the invitation code: guests cannot change it. */
  household: string;
  /** The names the guests typed when they opened the invitation. */
  names: string;
  text: string;
  /** Milliseconds since the Unix epoch. */
  at: number;
}

export const MAX_ENTRY = 500;

/** Viewers' identities start with this; the venue camera's identity is "venue". */
export const GUEST_PREFIX = 'guest-';
export const VENUE_IDENTITY = 'venue';
