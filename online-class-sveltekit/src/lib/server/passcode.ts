import { createHash, timingSafeEqual } from 'node:crypto';

/** The shortest teacher passcode the application accepts. */
export const MIN_PASSCODE_LENGTH = 8;

/**
 * Checks the teacher's passcode. This stands in for your sign-in: replace it
 * with your own accounts before real classes.
 */
export function passcodeMatches(given: unknown, expected: string): boolean {
  if (typeof given !== 'string') return false;
  // Compare digests in constant time, so the answer time says nothing about
  // how much of the passcode was right.
  const a = createHash('sha256').update(given).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}
