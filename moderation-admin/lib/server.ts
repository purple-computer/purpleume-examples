// Shared by the Route Handlers. Server-side only.
import { cookies } from 'next/headers';
import { ApiError, ConnectionError, PurpleumeClient } from '@purpleume/server';

import { isLoopback } from './ip';
import { MemoryStore } from './memory-store';
import { RedisStore } from './redis-store';
import { same, SESSION_SECONDS, sessionValue, validSession } from './rules';
import type { Store } from './store';

/** A missing or wrong setting. Answered with a 500 that says what to do. */
export class ConfigError extends Error {}

let client: PurpleumeClient | undefined;

/** The REST API, with the API key secret. Only the Route Handlers use it. */
export function purpleume(): PurpleumeClient {
  const secret = process.env.PURPLEUME_API_SECRET;
  if (!secret) throw new ConfigError('Set PURPLEUME_API_SECRET (see .env.example).');
  return (client ??= new PurpleumeClient({ apiSecret: secret }));
}

// The Upstash integration on Vercel sets KV_REST_API_*; a database created on
// upstash.com gives UPSTASH_REDIS_REST_*. Either works.
const redisUrl = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
const redisToken = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;

// Kept on globalThis so that the development server's reloads keep one store.
const g = globalThis as typeof globalThis & { moderationAdminStore?: Store };

export function store(): Store {
  if (g.moderationAdminStore) return g.moderationAdminStore;
  if (redisUrl && redisToken) {
    g.moderationAdminStore = new RedisStore(redisUrl, redisToken);
  } else if (process.env.VERCEL) {
    // Each request can run in a different instance on Vercel: the feed and
    // the sign-in limit in memory would not be shared.
    throw new ConfigError('Add an Upstash Redis database to the project (Storage in the Vercel dashboard).');
  } else {
    g.moderationAdminStore = new MemoryStore();
  }
  return g.moderationAdminStore;
}

// ---- The admin: a mock sign-in with one passcode ----

const COOKIE = 'moderation-admin';

function passcode(): string {
  const p = process.env.ADMIN_PASSCODE;
  if (!p || p.length < 12) throw new ConfigError('Set ADMIN_PASSCODE to at least 12 characters (see .env.example).');
  return p;
}

/** Checks the passcode and, when it is right, signs the admin in with a cookie. */
export async function signIn(given: string): Promise<boolean> {
  if (!same(given, passcode())) return false;
  const expires = Math.floor(Date.now() / 1000) + SESSION_SECONDS;
  (await cookies()).set(COOKIE, sessionValue(passcode(), expires), {
    httpOnly: true,
    // Strict: the browser does not send the cookie with a request that
    // another site starts, so another site cannot press the buttons for you.
    sameSite: 'strict',
    secure: process.env.NODE_ENV === 'production',
    maxAge: SESSION_SECONDS,
  });
  return true;
}

export async function signOut(): Promise<void> {
  (await cookies()).delete(COOKIE);
}

export async function isAdmin(): Promise<boolean> {
  return validSession(passcode(), (await cookies()).get(COOKIE)?.value, Math.floor(Date.now() / 1000));
}

/**
 * Runs a Route Handler for the signed-in admin only: 401 for everyone else,
 * a 500 that says what to do for a missing setting, and purpleUMe's own
 * error for a refused request.
 */
export async function adminOnly(run: () => Promise<Response>): Promise<Response> {
  return handle(async () => {
    if (!(await isAdmin())) return json({ error: 'not signed in' }, 401);
    return run();
  });
}

/**
 * Writes what an admin did to the log. A real console keeps this in a
 * database, with who did it and why (see the README).
 */
export function audit(action: string, details: Record<string, unknown>): void {
  console.log(JSON.stringify({ event: 'admin_action', action, ...details, at: new Date().toISOString() }));
}

// ---- Requests ----

/**
 * The client's IP address as the hosting platform reports it, or "" when the
 * application runs without a proxy in front (on your computer). Behind your
 * own proxy, make sure it sets X-Forwarded-For and that clients cannot.
 */
export function clientIp(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for');
  const ip = forwarded ? forwarded.split(',')[0].trim() : (request.headers.get('x-real-ip')?.trim() ?? '');
  // Next.js itself sets X-Forwarded-For to the loopback address on your
  // computer: everyone there shares it, so it says nothing about who they are.
  return isLoopback(ip) ? '' : ip;
}

/** Answers 429 when the IP address is over the limit for this kind of request. */
export async function limited(request: Request, kind: string, limit: number, windowSeconds: number): Promise<Response | null> {
  const ip = clientIp(request) || 'local';
  return (await store().hit(`${kind}:ip:${ip}`, limit, windowSeconds)) ? null : json({ error: 'too many requests, slow down' }, 429);
}

export function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
}

/** Turns a missing setting into a 500 that says what to do, and purpleUMe's errors into answers. */
export async function handle(run: () => Promise<Response>): Promise<Response> {
  try {
    return await run();
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(err.message);
      return json({ error: err.message }, 500);
    }
    if (err instanceof ApiError) {
      // The REST API refused: pass on its code (not_found, forbidden, ...)
      // so that the page can say what happened. 5xx becomes 502.
      return json({ error: err.code, message: err.message, requestId: err.requestId }, err.status >= 500 ? 502 : err.status);
    }
    if (err instanceof ConnectionError) return json({ error: err.code, message: 'purpleUMe could not be reached.' }, 502);
    throw err;
  }
}
