// The livestream's server-side rules: the room, the sessions, the passcode.
import { timingSafeEqual } from 'node:crypto';

import type { Kv } from './kv';

/** A guest who opened their invitation, or the venue (the couple, the organizer, the camera). */
export type Session =
  | { kind: 'guest'; id: string; household: string; names: string }
  | { kind: 'venue' };

/** One room per deployment. Set WEDDING_ROOM to stream another wedding. */
export function roomName(): string {
  return process.env.WEDDING_ROOM || 'wedding';
}

/** People who may watch with one invitation code at the same time. */
export const VIEWERS_PER_CODE = 3;

/**
 * True when the passcode is VENUE_PASSCODE. Without the variable, or with one
 * shorter than 12 characters, nobody can stream or open the keepsake page.
 */
export function venuePasscode(given: string): boolean {
  const want = process.env.VENUE_PASSCODE;
  if (!want || want.length < 12) {
    console.error('Set VENUE_PASSCODE to at least 12 characters (see .env.example).');
    return false;
  }
  const a = Buffer.from(given);
  const b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Wrong codes and passcodes allowed per address in ten minutes. */
const TRIES = 10;

/** Counts a wrong code or passcode; true once an address has tried too often. */
export async function tooManyTries(store: Kv, ip: string): Promise<boolean> {
  const window = Math.floor(Date.now() / 600_000);
  return (await store.incr(`tries:${ip || 'unknown'}:${window}`, 600)) > TRIES;
}

/** The client's address as the hosting platform reports it ("" on your computer). */
export function clientIp(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for');
  return forwarded ? forwarded.split(',')[0].trim() : '';
}
