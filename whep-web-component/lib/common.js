// What both token functions share: the signer, the request limit per IP
// address, the allowed origins and the JSON answer.
import { AccessToken } from '@purpleume/server';

// The room the player shows. One fixed room, decided on the server: a page
// cannot ask to watch another one.
export function roomName() {
  return process.env.ROOM || 'stage';
}

let signer;
let signerFor;
/** The token signer, or null without PURPLEUME_API_SECRET. */
export function accessToken() {
  const apiSecret = process.env.PURPLEUME_API_SECRET;
  if (!apiSecret) return null;
  if (signerFor !== apiSecret) {
    // Tokens are signed locally, without a request to purpleUMe.
    signer = new AccessToken({ apiSecret });
    signerFor = apiSecret;
  }
  return signer;
}

// Requests per IP address per minute, for each function.
export const LIMIT = 20;
const WINDOW_MS = 60_000;

/**
 * A counter per IP address, kept in memory. On Vercel each instance counts
 * for itself, so this slows a script down; it does not stop a crowd.
 */
export function limiter(limit = LIMIT) {
  const hits = new Map();
  return function allow(ip, now = Date.now()) {
    if (hits.size > 10_000) for (const [k, v] of hits) if (v.until <= now) hits.delete(k);
    const h = hits.get(ip);
    if (!h || h.until <= now) {
      hits.set(ip, { count: 1, until: now + WINDOW_MS });
      return true;
    }
    h.count++;
    return h.count <= limit;
  };
}

/** The client's address: Vercel and server.mjs both put it first in X-Forwarded-For. */
export function clientIp(request) {
  return (request.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || 'unknown';
}

/** ALLOWED_ORIGINS: the other sites that may put the player on their pages. */
export function allowedOrigins() {
  return (process.env.ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean);
}

/**
 * The CORS headers for this request, or null when its origin may not ask.
 * A page of this same server needs none; a page on another site needs its
 * origin in ALLOWED_ORIGINS.
 */
export function corsHeaders(request) {
  const origin = request.headers.get('origin');
  if (!origin) return {}; // same-origin GET, curl, or a server
  let host;
  try {
    host = new URL(origin).host;
  } catch {
    return null;
  }
  if (host === request.headers.get('host')) return {};
  if (!allowedOrigins().includes(origin)) return null;
  return { 'access-control-allow-origin': origin, vary: 'Origin' };
}

export function json(body, status = 200, headers = {}) {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store', ...headers } });
}
