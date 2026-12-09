// Who the visitor is, from the signed session cookie. Replace with your sign-in.
import { timingSafeEqual } from 'node:crypto';

import type { Kv } from './kv';

export interface User {
  id: string;
  name: string;
  /** Signed in to the review page with ADMIN_PASSCODE. */
  staff?: boolean;
}

/** The identity in rooms, in reports and on the blocklist. */
export function identityOf(u: User): string {
  return `u-${u.id}`;
}

/** True when the passcode is ADMIN_PASSCODE (at least 12 characters, or nobody is staff). */
export function adminPasscode(given: string): boolean {
  const want = process.env.ADMIN_PASSCODE;
  if (!want || want.length < 12) {
    console.error('Set ADMIN_PASSCODE to at least 12 characters (see .env.example).');
    return false;
  }
  const a = Buffer.from(given);
  const b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Counts a wrong passcode; true once an address has tried more than 10 times in ten minutes. */
export async function tooManyTries(store: Kv, request: Request): Promise<boolean> {
  const ip = request.headers.get('x-forwarded-for')?.split(',')[0].trim() || 'unknown';
  return (await store.incr(`tries:${ip}:${Math.floor(Date.now() / 600_000)}`, 600)) > 10;
}
