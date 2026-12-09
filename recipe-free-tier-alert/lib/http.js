// Small helpers shared by the function in api/. Server-side only.
import { createHash, timingSafeEqual } from 'node:crypto';

/** A missing or wrong setting. Answered with a 500 that says what to set. */
export class ConfigError extends Error {}

export function json(body, status = 200, headers = {}) {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store', ...headers } });
}

/** Vercel and server.mjs both put the client's address first in X-Forwarded-For. */
export function clientIp(request) {
  return (request.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || 'unknown';
}

// Counts requests per key in memory. On Vercel each instance counts for
// itself, so this slows a script down but does not stop one.
const hits = new Map();
export function allow(key, limit, windowMs, now = Date.now()) {
  if (hits.size > 10_000) for (const [k, v] of hits) if (v.until <= now) hits.delete(k);
  const h = hits.get(key);
  if (!h || h.until <= now) {
    hits.set(key, { count: 1, until: now + windowMs });
    return true;
  }
  h.count++;
  return h.count <= limit;
}

/** Compares two strings in constant time (hashed first, so the lengths match). */
export function same(given, want) {
  const a = createHash('sha256').update(String(given)).digest();
  const b = createHash('sha256').update(String(want)).digest();
  return timingSafeEqual(a, b);
}
