// Shared by the +server.ts routes. Under src/lib/server, which SvelteKit never
// bundles into the page.
import { json, type Cookies, type RequestEvent } from '@sveltejs/kit';
import { dev } from '$app/env';
import * as env from '$app/env/private';
import { AccessToken, PurpleumeClient } from '@purpleume/server';
import Stripe from 'stripe';

import { closeEndedRooms } from './close-rooms.ts';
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
} from './consultant.ts';
import { isLoopback } from './ip.ts';
import { MemoryStore } from './memory-store.ts';
import { RedisStore } from './redis-store.ts';
import type { Booking, Store } from './store.ts';

/** A setting is missing: answered as a 500 that says what to do. */
export class ConfigError extends Error {}

/** An answer with a status and { error }, thrown from inside a route. */
export class HttpAnswer extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

function apiSecret(): string {
  if (!env.PURPLEUME_API_SECRET) throw new ConfigError('Set PURPLEUME_API_SECRET (see .env.example).');
  return env.PURPLEUME_API_SECRET;
}

let tokens: AccessToken | undefined;
let client: PurpleumeClient | undefined;
let stripeClient: Stripe | undefined;

/** The REST API: closing a booking's room when its time is over. */
export function purpleume(): PurpleumeClient {
  return (client ??= new PurpleumeClient({ apiSecret: apiSecret() }));
}

export function stripe(): Stripe {
  if (!env.STRIPE_SECRET_KEY) throw new ConfigError('Set STRIPE_SECRET_KEY (see .env.example).');
  if (stripeClient) return stripeClient;
  // STRIPE_API_BASE is for tests against a stand-in for Stripe only.
  const base = env.STRIPE_API_BASE ? new URL(env.STRIPE_API_BASE) : null;
  stripeClient = new Stripe(
    env.STRIPE_SECRET_KEY,
    base ? { host: base.hostname, port: Number(base.port || (base.protocol === 'http:' ? 80 : 443)), protocol: base.protocol === 'http:' ? 'http' : 'https' } : {},
  );
  return stripeClient;
}

export function currency(): string {
  return (env.CURRENCY || 'usd').toLowerCase();
}

/** The webhook signing secret, or "" when it is not set. */
export function stripeWebhookSecret(): string {
  return env.STRIPE_WEBHOOK_SECRET ?? '';
}

/** CRON_SECRET, or "" when it is not set. */
export function cronSecret(): string {
  return env.CRON_SECRET ?? '';
}

// Kept on globalThis so that the development server's reloads keep one store.
const g = globalThis as typeof globalThis & { paidConsultationStore?: Store };

export function store(): Store {
  if (g.paidConsultationStore) return g.paidConsultationStore;
  const url = env.UPSTASH_REDIS_REST_URL ?? env.KV_REST_API_URL;
  const token = env.UPSTASH_REDIS_REST_TOKEN ?? env.KV_REST_API_TOKEN;
  if (url && token) {
    g.paidConsultationStore = new RedisStore(url, token);
  } else if (env.VERCEL) {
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
  const p = env.CONSULTANT_PASSCODE ?? '';
  if (p.length < 12) throw new ConfigError('Set CONSULTANT_PASSCODE to at least 12 characters (see .env.example).');
  return p;
}

const cookieOptions = (maxAge: number) => ({ httpOnly: true, sameSite: 'lax' as const, secure: !dev, path: '/', maxAge });

/** Checks the passcode and, when it is right, signs the consultant in with a cookie. */
export function signIn(cookies: Cookies, given: string): boolean {
  if (!same(given, passcode())) return false;
  cookies.set(CONSULTANT_COOKIE, sessionValue(passcode(), Date.now()), cookieOptions(SESSION_SECONDS));
  return true;
}

export function signOut(cookies: Cookies): void {
  cookies.delete(CONSULTANT_COOKIE, { path: '/' });
}

/** True when the request carries a valid consultant cookie. */
export function isConsultant(cookies: Cookies): boolean {
  return isSession(passcode(), cookies.get(CONSULTANT_COOKIE), Date.now());
}

/** Answers 401 unless the consultant is signed in. */
export function requireConsultant(cookies: Cookies): void {
  if (!isConsultant(cookies)) throw new HttpAnswer(401, 'sign in first');
}

// ---- The client: anonymous, a random id in a cookie ----

/**
 * The client's id: a random value in a cookie, made when they first book.
 * Their bookings open only in the browser that holds it.
 */
export function clientId(cookies: Cookies, create: boolean): string | null {
  const id = cookies.get(CLIENT_COOKIE);
  if (isClientId(id)) return id;
  if (!create) return null;
  const fresh = newClientId();
  cookies.set(CLIENT_COOKIE, fresh, cookieOptions(CLIENT_COOKIE_SECONDS));
  return fresh;
}

type BookingEvent = Pick<RequestEvent, 'params' | 'url' | 'cookies'>;

/**
 * The booking in the route, when the request may see it in the role of ?as=:
 * the consultant sees every booking, a client only their own. 404 otherwise.
 */
export async function bookingFor(event: BookingEvent): Promise<{ booking: Booking; role: Role }> {
  const id = (event.params as { id?: string }).id ?? '';
  const role = roleOf(event.url.searchParams.get('as') ?? undefined);
  const notFound = new HttpAnswer(404, 'no such booking');
  if (!/^[0-9a-f-]{36}$/.test(id) || !role) throw notFound;
  if (role === 'consultant' && !isConsultant(event.cookies)) throw notFound;
  const booking = await store().booking(id);
  if (!booking) throw notFound;
  if (role === 'client' && booking.clientId !== clientId(event.cookies, false)) throw notFound;
  return { booking, role };
}

// ---- Requests ----

/**
 * The client's IP address, or "" on your computer. Vercel fills it in; with
 * adapter-node behind a proxy, ADDRESS_HEADER says which header to read (see
 * render.yaml). Make sure clients cannot set that header themselves.
 */
export function clientIp(event: Pick<RequestEvent, 'getClientAddress'>): string {
  let ip = '';
  try {
    ip = event.getClientAddress() ?? '';
  } catch {
    return '';
  }
  // On your computer everyone shares the loopback address, so it says
  // nothing about who they are.
  return isLoopback(ip) ? '' : ip;
}

/**
 * Answers 429 when the client is over the limit for this kind of request.
 * `id` is the cookie id when there is one; the IP address is always counted.
 */
export async function limit(event: Pick<RequestEvent, 'getClientAddress'>, id: string | null, kind: string, max: number, windowSeconds: number): Promise<void> {
  const ip = clientIp(event);
  const s = store();
  const ok = (!id || (await s.hit(`${kind}:id:${id}`, max, windowSeconds))) && (!ip || (await s.hit(`${kind}:ip:${ip}`, max * 4, windowSeconds)));
  if (!ok) throw new HttpAnswer(429, 'too many requests, slow down');
}

/**
 * The lazy check: close the rooms of consultations that have ended, at most
 * once every 30 seconds whoever asks. The pages of a consultation ask for its
 * status every 20 seconds, so a room is closed soon after its end while anyone
 * is still on the page. The cron route (src/routes/api/cron/close-rooms) covers
 * the time when nobody is.
 *
 * It is awaited before the answer goes: SvelteKit has no waitUntil on every
 * platform, and on Vercel work left running after the answer can be stopped.
 * Most of the time it is one counter in the store and nothing else.
 */
export async function closeEndedRoomsSoon(): Promise<void> {
  try {
    if (!(await store().hit('close-rooms', 1, 30))) return;
    await closeEndedRooms(store(), (room) => purpleume().rooms.close(room), Date.now());
  } catch (err) {
    console.error('closing ended rooms:', err);
  }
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
    // Seconds to join. Never past the end of the slot (see rules.ts).
    ttl,
    // Written out: a token without grants allows everything.
    grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'] },
    // Moderate this participant's video, whatever the project's default is.
    moderation: true,
  });
}

/** The JSON body of a request, or {} when it is not a JSON object. */
export async function bodyOf(request: Request): Promise<Record<string, unknown>> {
  const body = (await request.json().catch(() => null)) as unknown;
  return body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
}

/**
 * Runs a JSON route: its result as JSON (`null` as an empty answer), never
 * cached; HttpAnswer and a missing setting as { error }.
 */
export async function answer(run: () => Promise<{ status?: number; body: unknown }>): Promise<Response> {
  const headers = { 'cache-control': 'no-store' };
  try {
    const { status = 200, body } = await run();
    return body === null ? new Response(null, { status, headers }) : json(body, { status, headers });
  } catch (err) {
    if (err instanceof HttpAnswer) return json({ error: err.message }, { status: err.status, headers });
    if (err instanceof ConfigError) {
      console.error(err.message);
      return json({ error: err.message }, { status: 500, headers });
    }
    throw err;
  }
}
