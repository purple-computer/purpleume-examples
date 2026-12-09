// Small helpers shared by the functions in api/. Server-side only.
import { createHash, timingSafeEqual } from 'node:crypto';

/** A missing or wrong setting. Answered with a 500 that says what to set. */
export class ConfigError extends Error {}

export function json(body, status = 200) {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
}

/** Compares two strings in constant time (hashed first, so the lengths match). */
export function same(given, want) {
  const a = createHash('sha256').update(String(given)).digest();
  const b = createHash('sha256').update(String(want)).digest();
  return timingSafeEqual(a, b);
}
