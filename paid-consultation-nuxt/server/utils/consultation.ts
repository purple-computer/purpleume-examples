// Shared by the API routes in server/api. Server-side only: Nuxt auto-imports
// these into server code, never into the page.
import { AccessToken, PurpleumeClient } from '@purpleume/server';
import type { H3Event } from 'h3';
import Stripe from 'stripe';

import { closeEndedRooms } from '../lib/close-rooms';
import {
  CLIENT_COOKIE,
  CLIENT_COOKIE_SECONDS,
  CONSULTANT_COOKIE,
  SESSION_SECONDS,
  isClientId,
  isSession,
  newClientId,
  roleOf,
  same,
  sessionValue,
  type Role,
} from '../lib/consultant';
import { isLoopback } from '../lib/ip';
import { MemoryStore } from '../lib/memory-store';
import { RedisStore } from '../lib/redis-store';
import type { Booking, Store } from '../lib/store';

/** A setting is missing: answered as a 500 that says what to do. */
export class ConfigError extends Error {}

/** An answer with a status and { error }, thrown from inside a handler. */
export class HttpAnswer extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/**
 * The private runtime config (nuxt.config.ts), never sent to the page. Each
 * value also comes from the name the other examples and the hosting platforms
 * use: PURPLEUME_API_SECRET, STRIPE_SECRET_KEY, and UPSTASH_REDIS_REST_* or the
 * KV_REST_API_* that the Upstash integration on Vercel sets.
 */
function settings() {
  const config = useRuntimeConfig();
  const env = process.env;
  return {
    apiSecret: config.purpleumeApiSecret || env.PURPLEUME_API_SECRET || '',
    passcode: config.consultantPasscode || env.CONSULTANT_PASSCODE || '',
    stripeKey: config.stripeSecretKey || env.STRIPE_SECRET_KEY || '',
    stripeWebhookSecret: config.stripeWebhookSecret || env.STRIPE_WEBHOOK_SECRET || '',
    currency: (config.currency || env.CURRENCY || 'usd').toLowerCase(),
    cronSecret: config.cronSecret || env.CRON_SECRET || '',
    redisUrl: config.upstashRedisRestUrl || env.UPSTASH_REDIS_REST_URL || env.KV_REST_API_URL || '',
    redisToken: config.upstashRedisRestToken || env.UPSTASH_REDIS_REST_TOKEN || env.KV_REST_API_TOKEN || '',
  };
}

function apiSecret(): string {
  const secret = settings().apiSecret;
  if (!secret) throw new ConfigError('Set PURPLEUME_API_SECRET (see .env.example).');
  return secret;
}

let tokens: AccessToken | undefined;
let client: PurpleumeClient | undefined;
let stripeClient: Stripe | undefined;

/** The REST API: closing a booking's room when its time is over. */
export function usePurpleume(): PurpleumeClient {
  return (client ??= new PurpleumeClient({ apiSecret: apiSecret() }));
}

export function useStripe(): Stripe {
  const key = settings().stripeKey;
  if (!key) throw new ConfigError('Set STRIPE_SECRET_KEY (see .env.example).');
  if (stripeClient) return stripeClient;
  // STRIPE_API_BASE is for tests against a stand-in for Stripe only.
  const base = process.env.STRIPE_API_BASE ? new URL(process.env.STRIPE_API_BASE) : null;
  stripeClient = new Stripe(
    key,
    base ? { host: base.hostname, port: Number(base.port || (base.protocol === 'http:' ? 80 : 443)), protocol: base.protocol === 'http:' ? 'http' : 'https' } : {},
  );
  return stripeClient;
}

export function currency(): string {
  return settings().currency;
}

/** The webhook signing secret, or "" when it is not set. */
export function stripeWebhookSecret(): string {
  return settings().stripeWebhookSecret;
}

/** CRON_SECRET, or "" when it is not set. */
export function cronSecret(): string {
  return settings().cronSecret;
}

// Kept on globalThis so that the development server's reloads keep one store.
const g = globalThis as typeof globalThis & { paidConsultationStore?: Store };

export function useStore(): Store {
  if (g.paidConsultationStore) return g.paidConsultationStore;
  const { redisUrl, redisToken } = settings();
  if (redisUrl && redisToken) {
    g.paidConsultationStore = new RedisStore(redisUrl, redisToken);
  } else if (process.env.VERCEL) {
    // Each request can run in a different instance on Vercel: bookings in
    // memory would be lost between requests.
    throw new ConfigError('Add an Upstash Redis database to the project (Storage in the Vercel dashboard).');
  } else {
    g.paidConsultationStore = new MemoryStore();
  }
  return g.paidConsultationStore;
}

// ---- The consultant: a mock sign-in with one passcode ----

function passcode(): string {
  const p = settings().passcode;
  if (p.length < 12) throw new ConfigError('Set CONSULTANT_PASSCODE to at least 12 characters (see .env.example).');
  return p;
}

/** Checks the passcode and, when it is right, signs the consultant in with a cookie. */
export function signIn(event: H3Event, given: string): boolean {
  if (!same(given, passcode())) return false;
  setCookie(event, CONSULTANT_COOKIE, sessionValue(passcode(), Date.now()), {
    httpOnly: true,
    sameSite: 'lax',
    secure: !import.meta.dev,
    path: '/',
    maxAge: SESSION_SECONDS,
  });
  return true;
}

export function signOut(event: H3Event): void {
  deleteCookie(event, CONSULTANT_COOKIE, { path: '/' });
}

/** True when the request carries a valid consultant cookie. */
export function isConsultant(event: H3Event): boolean {
  return isSession(passcode(), getCookie(event, CONSULTANT_COOKIE), Date.now());
}

/** Answers 401 unless the consultant is signed in. */
export function requireConsultant(event: H3Event): void {
  if (!isConsultant(event)) throw new HttpAnswer(401, 'sign in first');
}

// ---- The client: anonymous, a random id in a cookie ----

/**
 * The client's id: a random value in a cookie, made when they first book.
 * Their bookings open only in the browser that holds it.
 */
export function clientId(event: H3Event, create: boolean): string | null {
  const id = getCookie(event, CLIENT_COOKIE);
  if (isClientId(id)) return id;
  if (!create) return null;
  const fresh = newClientId();
  setCookie(event, CLIENT_COOKIE, fresh, {
    httpOnly: true,
    sameSite: 'lax',
    secure: !import.meta.dev,
    path: '/',
    maxAge: CLIENT_COOKIE_SECONDS,
  });
  return fresh;
}

/**
 * The booking in the route, when the request may see it in the role of ?as=:
 * the consultant sees every booking, a client only their own. 404 otherwise.
 */
export async function bookingFor(event: H3Event): Promise<{ booking: Booking; role: Role }> {
  const id = getRouterParam(event, 'id') ?? '';
  const role = roleOf(getQuery(event).as);
  const notFound = new HttpAnswer(404, 'no such booking');
  if (!/^[0-9a-f-]{36}$/.test(id) || !role) throw notFound;
  if (role === 'consultant' && !isConsultant(event)) throw notFound;
  const booking = await useStore().booking(id);
  if (!booking) throw notFound;
  if (role === 'client' && booking.clientId !== clientId(event, false)) throw notFound;
  return { booking, role };
}

// ---- Requests ----

/**
 * The client's IP address as the hosting platform reports it, or "" when the
 * application runs without a proxy in front (on your computer). Behind your
 * own proxy, make sure it sets X-Forwarded-For and that clients cannot.
 */
export function clientIp(event: H3Event): string {
  const ip = getRequestIP(event, { xForwardedFor: true }) ?? '';
  // On your computer everyone shares the loopback address, so it says
  // nothing about who they are.
  return isLoopback(ip) ? '' : ip;
}

/**
 * Answers 429 when the client is over the limit for this kind of request.
 * `id` is the cookie id when there is one; the IP address is always counted.
 */
export async function limit(event: H3Event, id: string | null, kind: string, max: number, windowSeconds: number): Promise<void> {
  const ip = clientIp(event);
  const s = useStore();
  const ok = (!id || (await s.hit(`${kind}:id:${id}`, max, windowSeconds))) && (!ip || (await s.hit(`${kind}:ip:${ip}`, max * 4, windowSeconds)));
  if (!ok) throw new HttpAnswer(429, 'too many requests, slow down');
}

/**
 * The lazy check: after answering, close the rooms of consultations that have
 * ended, at most once every 30 seconds whoever asks. The pages of a
 * consultation ask for its status every 20 seconds, so a room is closed soon
 * after its end while anyone is still on the page. The cron route
 * (server/api/cron/close-rooms.get.ts) covers the time when nobody is.
 */
export function closeEndedRoomsSoon(event: H3Event): void {
  // waitUntil: the platform keeps the function running until this is done,
  // after the answer has gone (on Vercel too).
  event.waitUntil(
    (async () => {
      try {
        if (!(await useStore().hit('close-rooms', 1, 30))) return;
        await closeEndedRooms(useStore(), (room) => usePurpleume().rooms.close(room), Date.now());
      } catch (err) {
        console.error('closing ended rooms:', err);
      }
    })(),
  );
}

/**
 * A connection token for one booking. The room and the identity come from the
 * booking and the role, never from the browser.
 */
export function mint(booking: Booking, role: Role, ttl: number): string {
  tokens ??= new AccessToken({ apiSecret: apiSecret() });
  return tokens.mint({
    room: booking.room,
    identity: role, // two people per room: "consultant" and "client"
    name: role === 'client' ? booking.clientName : 'Consultant',
    // Seconds to join. Never past the end of the slot (see server/lib/rules.ts).
    ttl,
    // Written out: a token without grants allows everything.
    grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'] },
    // Moderate this participant's video, whatever the project's default is.
    moderation: true,
  });
}

/**
 * Defines an API route that answers JSON { error } for HttpAnswer and for a
 * missing setting, and is never cached.
 */
export function defineConsultationHandler<T>(run: (event: H3Event) => Promise<T>) {
  return defineEventHandler(async (event) => {
    setHeader(event, 'cache-control', 'no-store');
    try {
      return await run(event);
    } catch (err) {
      if (err instanceof HttpAnswer) {
        setResponseStatus(event, err.status);
        return { error: err.message };
      }
      if (err instanceof ConfigError) {
        console.error(err.message);
        setResponseStatus(event, 500);
        return { error: err.message };
      }
      throw err;
    }
  });
}
