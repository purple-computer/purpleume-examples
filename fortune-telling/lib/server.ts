// Shared by the Route Handlers. Server-side only.
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { cookies } from 'next/headers';
import { after } from 'next/server';
import { AccessToken, PurpleumeClient } from '@purpleume/server';

import type { Role } from './billing';
import { parsePrice } from './billing';
import { ConfigError } from './errors';
import { isLoopback } from './ip';
import { MemoryStore } from './memory-store';
import { RedisStore } from './redis-store';
import type { Reading, Store } from './store';
import { settlePayment, stripe } from './stripe';
import { sweep } from './sweep';

export { ConfigError };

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

/** The REST API: closing a reading's room when it ends. */
export function purpleume(): PurpleumeClient {
  return (client ??= new PurpleumeClient({ apiSecret: apiSecret() }));
}

/** The price of a minute, in the smallest unit of the currency. */
export function pricePerMinute(): number {
  const p = parsePrice(process.env.PRICE_PER_MINUTE);
  if (typeof p === 'string') throw new ConfigError(p);
  return p;
}

// The Upstash integration on Vercel sets KV_REST_API_*; a database created on
// upstash.com gives UPSTASH_REDIS_REST_*. Either works.
const redisUrl = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
const redisToken = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;

// Kept on globalThis so that the development server's reloads keep one store.
const g = globalThis as typeof globalThis & { fortuneTellingStore?: Store };

export function store(): Store {
  if (g.fortuneTellingStore) return g.fortuneTellingStore;
  if (redisUrl && redisToken) {
    g.fortuneTellingStore = new RedisStore(redisUrl, redisToken);
  } else if (process.env.VERCEL) {
    // Each request can run in a different instance on Vercel: readings in
    // memory would be lost between requests.
    throw new ConfigError('Add an Upstash Redis database to the project (Storage in the Vercel dashboard).');
  } else {
    g.fortuneTellingStore = new MemoryStore();
  }
  return g.fortuneTellingStore;
}

// ---- The reader: a mock sign-in with one passcode ----

const READER_COOKIE = 'fortune-telling-reader';
const SESSION_SECONDS = 12 * 3600;

function passcode(): string {
  const p = process.env.CONSULTANT_PASSCODE;
  if (!p || p.length < 12) throw new ConfigError('Set CONSULTANT_PASSCODE to at least 12 characters (see .env.example).');
  return p;
}

function sign(value: string): string {
  return createHmac('sha256', passcode()).update(value).digest('base64url');
}

function same(a: string, b: string): boolean {
  // Compares digests, so that the time taken says nothing about the passcode.
  return timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());
}

/** Checks the passcode and, when it is right, signs the reader in with a cookie. */
export async function signIn(given: string): Promise<boolean> {
  if (!same(given, passcode())) return false;
  const expires = Math.floor(Date.now() / 1000) + SESSION_SECONDS;
  (await cookies()).set(READER_COOKIE, `${expires}.${sign(`reader.${expires}`)}`, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: SESSION_SECONDS,
  });
  return true;
}

export async function signOut(): Promise<void> {
  (await cookies()).delete(READER_COOKIE);
}

/**
 * True when the request carries a valid reader cookie. The cookie is signed
 * with the passcode, so changing the passcode signs the reader out.
 */
export async function isReader(): Promise<boolean> {
  const value = (await cookies()).get(READER_COOKIE)?.value;
  const m = value?.match(/^(\d+)\.([\w-]+)$/);
  if (!m || Number(m[1]) * 1000 < Date.now()) return false;
  return same(m[2], sign(`reader.${m[1]}`));
}

// ---- The client: anonymous, a random id in a cookie ----

const CLIENT_COOKIE = 'fortune-telling-client';

/**
 * The client's id: a random value in a cookie, made when they first start a
 * reading. Their readings open only in the browser that holds it.
 */
export async function clientId(create: boolean): Promise<string | null> {
  const jar = await cookies();
  const id = jar.get(CLIENT_COOKIE)?.value;
  if (id && /^c-[0-9a-f-]{36}$/.test(id)) return id;
  if (!create) return null;
  const fresh = `c-${crypto.randomUUID()}`;
  jar.set(CLIENT_COOKIE, fresh, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: 180 * 24 * 3600,
  });
  return fresh;
}

/**
 * The reading, when the request may see it in this role: the reader sees
 * every reading, a client only their own.
 */
export async function readingFor(id: string, role: string | null): Promise<{ reading: Reading; role: Role } | null> {
  if (!/^[0-9a-f-]{36}$/.test(id)) return null;
  if (role === 'reader') {
    if (!(await isReader())) return null;
  } else if (role !== 'client') {
    return null;
  }
  const reading = await store().reading(id);
  if (!reading) return null;
  if (role === 'client' && reading.clientId !== (await clientId(false))) return null;
  return { reading, role };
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

/**
 * Answers 429 when the client is over the limit for this kind of request.
 * `id` is the cookie id when there is one; the IP address is always counted.
 */
export async function limited(request: Request, id: string | null, kind: string, limit: number, windowSeconds: number): Promise<Response | null> {
  const ip = clientIp(request);
  const s = store();
  const ok = (!id || (await s.hit(`${kind}:id:${id}`, limit, windowSeconds))) && (!ip || (await s.hit(`${kind}:ip:${ip}`, limit * 4, windowSeconds)));
  return ok ? null : json({ error: 'too many requests, slow down' }, 429);
}

export function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
}

export const closeRoom = (room: string) => purpleume().rooms.close(room);

/**
 * The lazy check: after answering, move readings on (end them, charge them),
 * at most once every 10 seconds whoever asks. The reading pages ask for the
 * status every 5 seconds during a reading, so the minutes are watched while
 * anyone is on the page. The cron job (app/api/cron/sweep) covers the time
 * when nobody is.
 */
export function sweepSoon(): void {
  after(async () => {
    try {
      if (!(await store().hit('sweep', 1, 10))) return;
      await runSweep();
    } catch (err) {
      console.error('sweep:', err);
    }
  });
}

export function runSweep(): Promise<string[]> {
  return sweep(store(), { closeRoom, settle: (reading, amount) => settlePayment(stripe(), reading, amount) }, Date.now());
}

/**
 * A connection token for one reading. The room and the identity come from
 * the reading and the role, never from the browser.
 */
export function mint(reading: Reading, role: Role): string {
  return accessToken().mint({
    room: reading.room,
    identity: role, // two people per room: "reader" and "client"
    name: role === 'client' ? reading.clientName : 'Reader',
    // Seconds to join; people already in the call stay connected. The SDK
    // asks for a new one (getToken) when it reconnects, and an ended reading
    // gets none.
    ttl: 300,
    // Written out: a token without grants allows everything.
    grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'] },
    // Moderate this participant's video, whatever the project's default is.
    moderation: true,
  });
}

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
