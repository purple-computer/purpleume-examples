// Small helpers shared by the functions in api/. Server-side only.
import { timingSafeEqual } from 'node:crypto';

/** A missing or wrong setting. Answered with a 500 that says what to set. */
export class ConfigError extends Error {}

export function json(body, status = 200) {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
}

/** The request body as JSON, or null. */
export async function readJson(request) {
  return request.json().catch(() => null);
}

/** Vercel and server.mjs both put the client's address first in X-Forwarded-For. */
export function clientIp(request) {
  return (request.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || 'unknown';
}

// Counts requests per key in memory. On Vercel each instance counts for
// itself, so this slows a script down but does not stop one; put your
// platform's rate limiting or a shared store in front for more.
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

/** Compares two strings in constant time. */
export function same(given, want) {
  const a = Buffer.from(String(given));
  const b = Buffer.from(String(want));
  return a.length === b.length && timingSafeEqual(a, b);
}

/** One cookie of the request, or undefined. */
export function cookie(request, name) {
  for (const part of (request.headers.get('cookie') ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return undefined;
}
