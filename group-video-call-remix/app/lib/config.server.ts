// Settings read on the server only. The .server.ts suffix keeps this file,
// and the secrets it reads, out of the browser bundle.
import { createHash, timingSafeEqual } from 'node:crypto';

import { data } from 'react-router';

/** A missing or wrong setting: thrown as a 500 that says what to set. */
function configError(message: string): never {
  console.error(message);
  throw data(message, { status: 500 });
}

export function apiSecret(): string {
  const secret = process.env.PURPLEUME_API_SECRET;
  if (!secret) configError('Set PURPLEUME_API_SECRET on the server (see .env.example).');
  return secret;
}

/**
 * Compares a passcode with HOST_PASSCODE in constant time. The passcode
 * stands in for your sign-in.
 */
export function hostPasscodeMatches(given: unknown): boolean {
  const expected = process.env.HOST_PASSCODE ?? '';
  if (expected.length < 12) configError('Set HOST_PASSCODE to at least 12 characters (see .env.example).');
  if (typeof given !== 'string') return false;
  const a = createHash('sha256').update(given).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

/** A display name: trimmed, without control characters, at most 40 characters. */
export function cleanName(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[\p{Cc}\p{Cf}]/gu, '').trim().slice(0, 40);
}
