// Helpers of the functions in api/. Vercel does not turn files whose name
// starts with "_" into functions.
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

// Room names this page accepts: lowercase letters, digits and dashes.
export const ROOM_RE = /^[a-z0-9][a-z0-9-]{2,63}$/;
export const NAME_MAX = 40;

export function json(body, status = 200, headers = {}) {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store', ...headers } });
}

/** Vercel and server.mjs both put the client's address first in X-Forwarded-For. */
export function clientIp(request) {
  return (request.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || 'unknown';
}

// Requests per IP address per minute, counted in memory. On Vercel each
// instance counts for itself, so the limit is a brake, not a wall.
export const LIMIT = 20;
const WINDOW_MS = 60_000;
const hits = new Map();
export function allow(ip, now = Date.now()) {
  if (hits.size > 10_000) for (const [k, v] of hits) if (v.until <= now) hits.delete(k);
  const h = hits.get(ip);
  if (!h || h.until <= now) {
    hits.set(ip, { count: 1, until: now + WINDOW_MS });
    return true;
  }
  h.count++;
  return h.count <= LIMIT;
}

// --- Stand-in for your sign-in -------------------------------------------------
// A signed cookie that holds a user id and a name. In your application, delete
// this part and read the user from the session you already have.

const COOKIE = 'demo_session';
const HOURS_8 = 8 * 60 * 60;
const mac = (value) =>
  createHmac('sha256', process.env.PURPLEUME_API_SECRET).update(`from-azure session\n${value}`).digest('base64url');

/** The Set-Cookie value that signs a user in. */
export function sessionCookie(user, secure, now = Date.now()) {
  const value = Buffer.from(JSON.stringify({ ...user, exp: Math.floor(now / 1000) + HOURS_8 })).toString('base64url');
  return `${COOKIE}=${value}.${mac(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${HOURS_8}${secure ? '; Secure' : ''}`;
}

/** The signed-in user { id, name }, or null. */
export function userOf(request, now = Date.now()) {
  const cookies = (request.headers.get('cookie') ?? '').split(/;\s*/);
  const raw = cookies.find((c) => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);
  const [value, given] = raw?.split('.') ?? [];
  if (!value || !given) return null;
  const a = Buffer.from(given);
  const b = Buffer.from(mac(value));
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  const { id, name, exp } = JSON.parse(Buffer.from(value, 'base64url').toString());
  return exp > now / 1000 ? { id, name } : null;
}

export const newUserId = () => `user-${randomUUID()}`;
