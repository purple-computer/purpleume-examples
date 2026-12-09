import { createHash, timingSafeEqual } from 'node:crypto';

/** A display name: trimmed, without control characters, at most 40 characters. */
export function cleanName(value: unknown): string {
  if (typeof value !== 'string') return '';
  return [...value.replace(/[\p{Cc}\p{Cf}]/gu, '').trim()].slice(0, 40).join('');
}

/** Compares a passcode with the expected one in constant time. */
export function passcodeMatches(expected: string, given: unknown): boolean {
  if (typeof given !== 'string') return false;
  const a = createHash('sha256').update(given).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}
