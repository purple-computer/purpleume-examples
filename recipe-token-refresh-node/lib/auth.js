// Settings, the session cookie and the token signer, shared by api/login.js
// and api/token.js. (On Vercel, files in api/ are functions; this one is not.)
import { createHmac, timingSafeEqual } from 'node:crypto';

import { AccessToken } from '@purpleume/server';

export const SESSION_HOURS = 8;

/** The settings from the environment, or an error message saying what is missing. */
export function settings(env = process.env) {
  const apiSecret = env.PURPLEUME_API_SECRET ?? '';
  const passcode = env.ROOM_PASSCODE ?? '';
  const ttl = Number(env.TOKEN_TTL || 300);
  const rooms = (env.ROOMS || 'lobby').split(',').map((s) => s.trim()).filter(Boolean);
  if (!apiSecret || passcode.length < 12) return { error: 'Set PURPLEUME_API_SECRET and ROOM_PASSCODE (12 characters or more) on the server' };
  // The server refuses tokens outside 60 to 86400 seconds.
  if (!Number.isInteger(ttl) || ttl < 60 || ttl > 86_400) return { error: 'TOKEN_TTL must be 60 to 86400 seconds' };
  return { apiSecret, passcode, ttl, rooms };
}

// One signer per API key, made once: on Vercel a warm function reuses it.
const signers = new Map();
export function signerFor(apiSecret) {
  let s = signers.get(apiSecret);
  if (!s) signers.set(apiSecret, (s = new AccessToken({ apiSecret })));
  return s;
}

/** Compares two strings in constant time (hashing makes the lengths equal). */
export function same(given, want) {
  const a = createHmac('sha256', 'passcode').update(String(given ?? '')).digest();
  const b = createHmac('sha256', 'passcode').update(want).digest();
  return timingSafeEqual(a, b);
}

const sessionKey = (apiSecret) => createHmac('sha256', apiSecret).update('recipe-token-refresh-node session v1').digest();

/**
 * The session cookie: base64url(JSON).HMAC, with a key derived from the API
 * key secret. Stand-in for your own sessions; it holds the user's id, name
 * and when the session ends.
 */
export function encodeSession(apiSecret, user) {
  const data = Buffer.from(JSON.stringify(user)).toString('base64url');
  return `${data}.${createHmac('sha256', sessionKey(apiSecret)).update(data).digest('base64url')}`;
}

export function decodeSession(apiSecret, value, now = Date.now()) {
  const [data, sig] = String(value ?? '').split('.');
  if (!data || !sig) return null;
  const want = Buffer.from(createHmac('sha256', sessionKey(apiSecret)).update(data).digest('base64url'));
  const got = Buffer.from(sig);
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  try {
    const user = JSON.parse(Buffer.from(data, 'base64url').toString());
    return typeof user.exp === 'number' && user.exp > now && typeof user.id === 'string' ? user : null;
  } catch {
    return null;
  }
}

export function cookieOf(request, name) {
  for (const part of (request.headers.get('cookie') ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return '';
}

export function json(body, status = 200, headers = {}) {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store', ...headers } });
}
