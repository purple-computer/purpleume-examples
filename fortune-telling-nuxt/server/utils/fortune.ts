// Shared by the server routes. Server-side only: Nuxt auto-imports these into
// server code, never into the page. The rules themselves are in server/lib,
// without Nitro, so that the tests can call them directly.
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { AccessToken, PurpleumeClient } from '@purpleume/server';
import type { H3Event } from 'h3';
import type Stripe from 'stripe';

import type { Role } from '../lib/billing';
import { parsePrice } from '../lib/billing';
import { isLoopback } from '../lib/ip';
import { MemoryStore } from '../lib/memory-store';
import { RedisStore } from '../lib/redis-store';
import type { Reading, Store } from '../lib/store';
import { currencyOf, settlePayment, stripeClient } from '../lib/stripe';
import { sweep } from '../lib/sweep';

/** A setting is missing: answered as a 500 that says what to do. */
export class ConfigError extends Error {}

type Key = 'purpleumeApiSecret' | 'purpleumeWebhookSecret' | 'consultantPasscode' | 'pricePerMinute' | 'currency' | 'stripeSecretKey' | 'stripeWebhookSecret' | 'stripeApiBase' | 'cronSecret';

/**
 * A value of the private runtime config (nuxt.config.ts), never sent to the
 * page, or else the environment variable the other examples use.
 */
export function setting(key: Key, envName: string): string {
  return String(useRuntimeConfig()[key] || process.env[envName] || '');
}

function apiSecret(): string {
  const secret = setting('purpleumeApiSecret', 'PURPLEUME_API_SECRET');
  if (!secret) throw new ConfigError('Set PURPLEUME_API_SECRET (see .env.example).');
  return secret;
}

let tokens: { secret: string; signer: AccessToken } | undefined;
/** Signs connection tokens locally, without a request to purpleUMe. */
export function useAccessToken(): AccessToken {
  const secret = apiSecret();
  if (tokens?.secret !== secret) tokens = { secret, signer: new AccessToken({ apiSecret: secret }) };
  return tokens.signer;
}

let client: { secret: string; api: PurpleumeClient } | undefined;
/** The REST API: closing a reading's room when it ends. */
export function usePurpleume(): PurpleumeClient {
  const secret = apiSecret();
  if (client?.secret !== secret) client = { secret, api: new PurpleumeClient({ apiSecret: secret }) };
  return client.api;
}

let payments: { key: string; stripe: Stripe } | undefined;
export function useStripe(): Stripe {
  const key = setting('stripeSecretKey', 'STRIPE_SECRET_KEY');
  if (!key) throw new ConfigError('Set STRIPE_SECRET_KEY (see .env.example).');
  const base = setting('stripeApiBase', 'STRIPE_API_BASE');
  if (payments?.key !== `${key} ${base}`) payments = { key: `${key} ${base}`, stripe: stripeClient(key, base) };
  return payments.stripe;
}

export function currency(): string {
  return currencyOf(setting('currency', 'CURRENCY'));
}

/** The price of a minute, in the smallest unit of the currency. */
export function pricePerMinute(): number {
  const p = parsePrice(setting('pricePerMinute', 'PRICE_PER_MINUTE'));
  if (typeof p === 'string') throw new ConfigError(p);
  return p;
}

// Kept on globalThis so that the development server's reloads keep one store.
const g = globalThis as typeof globalThis & { fortuneTellingStore?: Store };

export function useStore(): Store {
  if (g.fortuneTellingStore) return g.fortuneTellingStore;
  // The Upstash integration on Vercel sets KV_REST_API_*; a database created
  // on upstash.com gives UPSTASH_REDIS_REST_*. Either works.
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (url && token) {
    g.fortuneTellingStore = new RedisStore(url, token);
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
  const p = setting('consultantPasscode', 'CONSULTANT_PASSCODE');
  if (p.length < 12) throw new ConfigError('Set CONSULTANT_PASSCODE to at least 12 characters (see .env.example).');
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
export function signIn(event: H3Event, given: string): boolean {
  if (!same(given, passcode())) return false;
  const expires = Math.floor(Date.now() / 1000) + SESSION_SECONDS;
  setCookie(event, READER_COOKIE, `${expires}.${sign(`reader.${expires}`)}`, {
    httpOnly: true,
    sameSite: 'lax',
    secure: !import.meta.dev,
    path: '/',
    maxAge: SESSION_SECONDS,
  });
  return true;
}

export function signOut(event: H3Event): void {
  deleteCookie(event, READER_COOKIE, { path: '/' });
}

/**
 * True when the request carries a valid reader cookie. The cookie is signed
 * with the passcode, so changing the passcode signs the reader out.
 */
export function isReader(event: H3Event): boolean {
  const m = getCookie(event, READER_COOKIE)?.match(/^(\d+)\.([\w-]+)$/);
  if (!m?.[1] || !m[2] || Number(m[1]) * 1000 < Date.now()) return false;
  return same(m[2], sign(`reader.${m[1]}`));
}

// ---- The client: anonymous, a random id in a cookie ----

const CLIENT_COOKIE = 'fortune-telling-client';

/**
 * The client's id: a random value in a cookie, made when they first start a
 * reading. Their readings open only in the browser that holds it.
 */
export function clientId(event: H3Event, create: true): string;
export function clientId(event: H3Event, create: false): string | null;
export function clientId(event: H3Event, create: boolean): string | null {
  const id = getCookie(event, CLIENT_COOKIE);
  if (id && /^c-[0-9a-f-]{36}$/.test(id)) return id;
  if (!create) return null;
  const fresh = `c-${crypto.randomUUID()}`;
  setCookie(event, CLIENT_COOKIE, fresh, {
    httpOnly: true,
    sameSite: 'lax',
    secure: !import.meta.dev,
    path: '/',
    maxAge: 180 * 24 * 3600,
  });
  return fresh;
}

/**
 * The reading of the route's `id`, when the request may see it in the role
 * of `?as=`: the reader sees every reading, a client only their own.
 */
export async function readingFor(event: H3Event): Promise<{ reading: Reading; role: Role } | null> {
  const id = getRouterParam(event, 'id') ?? '';
  const role = getQuery(event).as;
  if (!/^[0-9a-f-]{36}$/.test(id)) return null;
  if (role === 'reader') {
    if (!isReader(event)) return null;
  } else if (role !== 'client') {
    return null;
  }
  const reading = await useStore().reading(id);
  if (!reading) return null;
  if (role === 'client' && reading.clientId !== clientId(event, false)) return null;
  return { reading, role };
}

// ---- Requests ----

/**
 * The client's IP address as the hosting platform reports it, or "" on your
 * computer. Behind your own proxy, make sure it sets X-Forwarded-For and that
 * clients cannot.
 */
export function clientIp(event: H3Event): string {
  const ip = getRequestIP(event, { xForwardedFor: true }) ?? '';
  // Everyone on your computer shares the loopback address, so it says
  // nothing about who they are.
  return isLoopback(ip) ? '' : ip;
}

/**
 * A 429 answer when the client is over the limit for this kind of request,
 * else null. `id` is the cookie id when there is one; the IP address is
 * always counted.
 */
export async function limited(event: H3Event, id: string | null, kind: string, limit: number, windowSeconds: number): Promise<{ status: number; body: { error: string } } | null> {
  const ip = clientIp(event);
  const s = useStore();
  const ok = (!id || (await s.hit(`${kind}:id:${id}`, limit, windowSeconds))) && (!ip || (await s.hit(`${kind}:ip:${ip}`, limit * 4, windowSeconds)));
  return ok ? null : { status: 429, body: { error: 'too many requests, slow down' } };
}

export async function closeRoom(room: string): Promise<void> {
  await usePurpleume().rooms.close(room);
}

export function runSweep(): Promise<string[]> {
  return sweep(useStore(), { closeRoom, settle: (reading, amount) => settlePayment(useStripe(), reading, amount) }, Date.now());
}

/**
 * The lazy check: after answering, move readings on (end them, charge them),
 * at most once every 10 seconds whoever asks. The reading pages ask for the
 * status every 5 seconds during a reading, so the minutes are watched while
 * anyone is on the page. The cron route and server/plugins/sweep.ts cover the
 * time when nobody is.
 */
export function sweepSoon(event: H3Event): void {
  event.waitUntil(
    (async () => {
      try {
        if (!(await useStore().hit('sweep', 1, 10))) return;
        await runSweep();
      } catch (err) {
        console.error('sweep:', err);
      }
    })(),
  );
}

/**
 * A connection token for one reading. The room and the identity come from
 * the reading and the role, never from the browser.
 */
export function mint(reading: Reading, role: Role): string {
  return useAccessToken().mint({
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

/** An API route that answers JSON { error } for a missing setting, and is never cached. */
export function defineFortuneHandler<T>(run: (event: H3Event) => Promise<T> | T) {
  return defineEventHandler(async (event) => {
    setResponseHeader(event, 'cache-control', 'no-store');
    try {
      return await run(event);
    } catch (err) {
      if (err instanceof ConfigError) {
        console.error(err.message);
        setResponseStatus(event, 500);
        return { error: err.message };
      }
      throw err;
    }
  });
}

/** Sets the status of an { status, body } answer and returns the body. */
export function answer<B>(event: H3Event, a: { status: number; body: B }): B {
  setResponseStatus(event, a.status);
  return a.body;
}
