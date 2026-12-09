// The guest list. A stand-in for your database: one entry per household, and
// one invitation code each. The codes are not stored anywhere: each is an
// HMAC of the household's id with a key derived from the API key secret, so
// `npm run codes` prints the same codes every time, and a guessed code does
// not work.
import { createHmac, timingSafeEqual } from 'node:crypto';

import { apiSecret } from './purpleume';

export interface Household {
  /** Short and stable: part of the viewers' identities. Letters, digits and "-". */
  id: string;
  /** As the couple writes it, for the guest book and the keepsake page. */
  name: string;
}

export const HOUSEHOLDS: Household[] = [
  { id: 'tanaka', name: 'The Tanaka family' },
  { id: 'garcia', name: 'Grandma and Grandpa Garcia' },
  { id: 'okafor', name: 'Chidi and Ada Okafor' },
  { id: 'lindqvist', name: 'The Lindqvists' },
];

/** The invitation code of a household: 10 characters, typed from a printed card. */
export function codeFor(householdId: string): string {
  const mac = createHmac('sha256', apiSecret()).update(`wedding invitation\n${householdId}`).digest();
  // Crockford's base 32 without I, L, O and U: no letters that look like digits.
  const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  return [...mac.subarray(0, 10)].map((b) => alphabet[b & 31]).join('');
}

/** The household a code belongs to, or null. Letter case and spaces do not matter. */
export function householdFor(code: string): Household | null {
  const given = Buffer.from(code.toUpperCase().replace(/[\s-]/g, ''));
  for (const h of HOUSEHOLDS) {
    const want = Buffer.from(codeFor(h.id));
    if (given.length === want.length && timingSafeEqual(given, want)) return h;
  }
  return null;
}

export function householdById(id: string): Household | null {
  return HOUSEHOLDS.find((h) => h.id === id) ?? null;
}
