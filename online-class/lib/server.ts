// Shared by the Route Handlers. Server-side only.
import { createHash, timingSafeEqual } from 'node:crypto';
import { cookies } from 'next/headers';
import { AccessToken, PurpleumeClient } from '@purpleume/server';
import { Redis } from '@upstash/redis';

import { isLoopback } from './ip';
import { MemoryStore } from './memory-store';
import { RedisStore } from './redis-store';
import { CLASS_SECONDS, TEACHER_IDENTITY } from './store';
import type { Session, Store } from './store';

export class ConfigError extends Error {}

function apiSecret(): string {
  const secret = process.env.PURPLEUME_API_SECRET;
  if (!secret) throw new ConfigError('Set PURPLEUME_API_SECRET (see .env.example).');
  return secret;
}

let tokens: AccessToken | undefined;
let client: PurpleumeClient | undefined;

/** Signs connection tokens locally, without a request to purpleUMe. */
export function accessToken(): AccessToken {
  return (tokens ??= new AccessToken({ apiSecret: apiSecret() }));
}

/** The REST API: messages from the server, muting a student, closing the room. */
export function purpleume(): PurpleumeClient {
  return (client ??= new PurpleumeClient({ apiSecret: apiSecret() }));
}

/**
 * Checks the teacher's passcode. This stands in for your sign-in: replace it
 * with your own accounts before real classes.
 */
export function teacherPasscodeMatches(given: unknown): boolean {
  const expected = process.env.TEACHER_PASSCODE ?? '';
  if (expected.length < 8) throw new ConfigError('Set TEACHER_PASSCODE to at least 8 characters (see .env.example).');
  if (typeof given !== 'string') return false;
  // Compare digests in constant time, so the answer time says nothing about
  // how much of the passcode was right.
  const a = createHash('sha256').update(given).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

// The Upstash integration on Vercel sets KV_REST_API_*; a database created on
// upstash.com gives UPSTASH_REDIS_REST_*. Either works.
const redisUrl = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
const redisToken = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;

// Kept on globalThis so that the development server's reloads keep one store.
const g = globalThis as typeof globalThis & { onlineClassStore?: Store };

export function store(): Store {
  if (g.onlineClassStore) return g.onlineClassStore;
  if (redisUrl && redisToken) {
    g.onlineClassStore = new RedisStore(new Redis({ url: redisUrl, token: redisToken }));
  } else if (process.env.VERCEL) {
    // Each request can run in a different instance on Vercel: classes kept in
    // memory would be found by almost nobody.
    throw new ConfigError('Add an Upstash Redis database to the project (Storage in the Vercel dashboard).');
  } else {
    g.onlineClassStore = new MemoryStore();
  }
  return g.onlineClassStore;
}

const COOKIE = 'online-class-session';

/** The random id in the session cookie, or null. It is never shown to anyone else. */
export async function sessionId(): Promise<string | null> {
  const id = (await cookies()).get(COOKIE)?.value;
  return id && /^[0-9a-f-]{36}$/.test(id) ? id : null;
}

/** The session behind the visitor's cookie, or null. */
export async function currentSession(): Promise<Session | null> {
  const id = await sessionId();
  return id ? store().getSession(id) : null;
}

/** Starts a new session for the visitor: a new random cookie, whatever they had before. */
export async function startSession(session: Session): Promise<void> {
  const id = crypto.randomUUID();
  await store().setSession(id, session);
  (await cookies()).set(COOKIE, id, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: CLASS_SECONDS,
  });
}

export async function endSession(): Promise<void> {
  const id = await sessionId();
  if (id) await store().deleteSession(id);
  (await cookies()).delete(COOKIE);
}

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

/**
 * Answers 429 when the client is over the limit for this kind of request:
 * `limit` per session (when there is one) and four times that per IP address.
 * Without a session the IP address is all there is, so it gets `limit` alone.
 */
export async function limited(request: Request, who: string | null, kind: string, limit: number, windowSeconds: number): Promise<Response | null> {
  const ip = clientIp(request);
  let ok = true;
  if (who) ok = await store().hit(`${kind}:id:${who}`, limit, windowSeconds);
  if (ok && ip) ok = await store().hit(`${kind}:ip:${ip}`, who ? limit * 4 : limit, windowSeconds);
  // Without an IP address (your computer, or your own server without a proxy)
  // requests without a session share one counter.
  if (ok && !ip && !who) ok = await store().hit(`${kind}:anonymous`, limit, windowSeconds);
  return ok ? null : json({ error: 'too many requests, slow down' }, 429);
}

export function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
}

// purpleume:excerpt start
/**
 * A connection token for the session's class. The room and the identity come
 * from the server; whether a student may publish comes from the store, where
 * only the teacher can change it.
 */
export async function mintFor(session: Session, room: string): Promise<string> {
  const base = {
    room,
    identity: session.identity,
    ttl: 600, // seconds to join; people already in the class stay connected
    // Moderate this participant's video, whatever the project's default is.
    moderation: true,
  };
  if (session.role === 'teacher') {
    return accessToken().mint({
      ...base,
      name: 'Teacher',
      metadata: JSON.stringify({ role: 'teacher' }),
      // Written out: a token without grants allows everything.
      grants: { publish: true, subscribe: true, sources: ['camera', 'microphone', 'screen'], message: true },
    });
  }
  const allowed = await store().isAllowed(session.code, session.identity);
  return accessToken().mint({
    ...base,
    name: session.name,
    metadata: JSON.stringify({ role: 'student' }),
    grants: allowed
      ? { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: true }
      : // Watches, listens and chats. Publishing anything is refused.
        { publish: false, subscribe: true, sources: [], message: true },
  });
}
// purpleume:excerpt end

export { TEACHER_IDENTITY };

/** Turns a missing setting into a 500 that says what to do. */
export async function handle(run: () => Promise<Response>): Promise<Response> {
  try {
    return await run();
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(err.message);
      return json({ error: err.message }, 500);
    }
    throw err;
  }
}

/** Reads a JSON body, or {} when it is not JSON. */
export async function body(request: Request): Promise<Record<string, unknown>> {
  try {
    const value: unknown = await request.json();
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
