// Keys of this app's own, derived from the API key secret: the interviewer's
// cookie, the candidate's link. No Nuxt or h3 here, so the tests call it
// directly.
import { createHmac, timingSafeEqual } from 'node:crypto';

export function mac(secret: string, kind: string, ...parts: string[]): string {
  return createHmac('sha256', secret).update(['job-interview-nuxt', kind, ...parts].join('\n')).digest('base64url');
}

/** Compares in constant time. */
export function same(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
