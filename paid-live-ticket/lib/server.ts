// Shared by the Route Handlers. Server-side only.
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { cookies } from 'next/headers';
import { AccessToken, ApiError, PurpleumeClient } from '@purpleume/server';

import { ConfigError } from './errors';
import { doors, readEvent } from './event';
import type { ShowEvent } from './event';
import { isLoopback } from './ip';
import { MemoryStore } from './memory-store';
import { RedisStore } from './redis-store';
import type { Store, Ticket } from './store';

export { ConfigError };

/** The performer's identity when they go live from the browser. */
export const HOST_IDENTITY = 'host';
/** The identity of a broadcast from OBS over WHIP. */
export const STUDIO_IDENTITY = 'studio';

function apiSecret(): string {
  const secret = process.env.PURPLEUME_API_SECRET;
  if (!secret) throw new ConfigError('Set PURPLEUME_API_SECRET (see .env.example).');
  return secret;
}

function hostPasscode(): string {
  const passcode = process.env.HOST_PASSCODE;
  // The sign-in page is public: a short passcode could be guessed.
  if (!passcode || passcode.length < 12) throw new ConfigError('Set HOST_PASSCODE to at least 12 characters (see .env.example).');
  return passcode;
}

let tokens: AccessToken | undefined;
let client: PurpleumeClient | undefined;

/** Signs connection tokens locally, without a request to purpleUMe. */
export function accessToken(): AccessToken {
  return (tokens ??= new AccessToken({ apiSecret: apiSecret() }));
}

/** The REST API: removing the viewer of a refunded ticket. */
export function purpleume(): PurpleumeClient {
  return (client ??= new PurpleumeClient({ apiSecret: apiSecret() }));
}

export function showEvent(): ShowEvent {
  return readEvent(process.env);
}

// The Upstash integration on Vercel sets KV_REST_API_*; a database created on
// upstash.com gives UPSTASH_REDIS_REST_*. Either works.
const redisUrl = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
const redisToken = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;

// Kept on globalThis so that the development server's reloads keep one store.
const g = globalThis as typeof globalThis & { paidLiveTicketStore?: Store };

export function store(): Store {
  if (g.paidLiveTicketStore) return g.paidLiveTicketStore;
  if (redisUrl && redisToken) {
    g.paidLiveTicketStore = new RedisStore(redisUrl, redisToken);
  } else if (process.env.VERCEL) {
    // Each request can run in a different instance on Vercel: tickets in
    // memory would be lost between requests.
    throw new ConfigError('Add an Upstash Redis database to the project (Storage in the Vercel dashboard).');
  } else {
    g.paidLiveTicketStore = new MemoryStore();
  }
  return g.paidLiveTicketStore;
}

/** A ticket id from a URL, or null when it cannot be one. */
export function ticketId(value: string): string | null {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value) ? value : null;
}

// ---- The performer: a stand-in sign-in with one passcode ----

const HOST_COOKIE = 'paid-live-ticket-host';
const HOST_SESSION_SECONDS = 12 * 3600;

function sessionKey(): Buffer {
  // Changing either the passcode or the API key signs the performer out.
  return createHmac('sha256', apiSecret()).update(`paid-live-ticket-host:${hostPasscode()}`).digest();
}

function sign(expires: number): string {
  return createHmac('sha256', sessionKey()).update(`host:${expires}`).digest('base64url');
}

function same(a: string, b: string): boolean {
  // Compares digests, so the time taken says nothing about the passcode.
  return timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());
}

/** Checks the passcode and, when it is right, sets the performer's cookie. */
export async function signInHost(passcode: unknown): Promise<boolean> {
  if (typeof passcode !== 'string' || !same(passcode, hostPasscode())) return false;
  const expires = Math.floor(Date.now() / 1000) + HOST_SESSION_SECONDS;
  (await cookies()).set(HOST_COOKIE, `${expires}.${sign(expires)}`, {
    httpOnly: true,
    sameSite: 'strict',
    secure: process.env.NODE_ENV === 'production',
    maxAge: HOST_SESSION_SECONDS,
  });
  return true;
}

export async function signOutHost(): Promise<void> {
  (await cookies()).delete(HOST_COOKIE);
}

/** True when the request carries a valid performer cookie. */
export async function isHost(): Promise<boolean> {
  const value = (await cookies()).get(HOST_COOKIE)?.value ?? '';
  const [expires, mac] = value.split('.');
  if (!/^\d+$/.test(expires ?? '') || !mac) return false;
  if (Number(expires) < Date.now() / 1000) return false;
  return same(mac, sign(Number(expires)));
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

/** Answers 429 when this IP address (or this key) is over the limit for this kind of request. */
export async function limited(request: Request, key: string, kind: string, limit: number, windowSeconds: number): Promise<Response | null> {
  const ip = clientIp(request);
  const ok = (await store().hit(`${kind}:${key}`, limit, windowSeconds)) && (!ip || (await store().hit(`${kind}:ip:${ip}`, limit * 10, windowSeconds)));
  return ok ? null : json({ error: 'too many requests, slow down' }, 429);
}

export function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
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

/** Reads a JSON body, or {} when there is none or it is not JSON. */
export async function body(request: Request): Promise<Record<string, unknown>> {
  try {
    const value: unknown = await request.json();
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

// ---- Tokens ----

export type TicketTokenResult = { token: string } | { status: number; error: string; opensAt?: number | null };

// purpleume:excerpt start
/**
 * A viewer's token for one ticket, or the reason there is none. Only a paid
 * ticket gets one, and only while the doors are open. The room and the
 * identity come from the ticket, never from the browser.
 */
export function ticketToken(ticket: Ticket, event: ShowEvent, now: number): TicketTokenResult {
  if (ticket.status === 'pending') return { status: 402, error: 'the payment is not confirmed yet' };
  if (ticket.status !== 'paid') return { status: 403, error: `this ticket is ${ticket.status}` };
  const d = doors(event, now);
  if (!d.open) return d.why === 'not_yet' ? { status: 403, error: 'the doors are not open yet', opensAt: d.opensAt } : { status: 410, error: 'the show is over' };

  // Ten minutes to join, never past the end of the show. Viewers already in
  // the room stay connected; getToken asks again when they reconnect.
  const ttl = d.closesAt === null ? 600 : Math.max(60, Math.min(600, Math.floor((d.closesAt - now) / 1000)));
  const token = accessToken().mint({
    room: event.room,
    // One identity per ticket: a second device with the same ticket replaces
    // the first (it is disconnected with the reason "replaced").
    identity: ticket.identity,
    name: 'Viewer',
    ttl,
    // Watch only. Written out: a token without grants allows everything.
    grants: { publish: false, subscribe: true, sources: [], message: false },
  });
  return { token };
}
// purpleume:excerpt end

/** The performer's token for the browser: camera and microphone, moderated. */
export function hostToken(event: ShowEvent): string {
  return accessToken().mint({
    room: event.room,
    identity: HOST_IDENTITY,
    name: 'Performer',
    ttl: 600,
    grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false },
    moderation: true,
  });
}

/** How long OBS can connect with a WHIP token. */
export const WHIP_HOURS = 6;

/**
 * The performer's token for OBS over WHIP. It is the stream key: OBS uses the
 * same token each time it connects or reconnects, so it lasts the whole show.
 */
export function whipToken(event: ShowEvent): string {
  return accessToken().mint({
    room: event.room,
    identity: STUDIO_IDENTITY, // one encoder at a time: a second one replaces the first
    name: 'Performer',
    ttl: WHIP_HOURS * 3600,
    grants: { publish: true, subscribe: false, sources: ['camera', 'microphone'], message: false },
    moderation: true,
  });
}

/**
 * Removes a refunded ticket's viewer from the room, and keeps that identity
 * out until its tokens expire (ban). A viewer who is not in the room is fine.
 */
export async function removeViewer(ticket: Ticket): Promise<void> {
  try {
    await purpleume().participants.remove(showEvent().room, ticket.identity, { ban: true });
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) return;
    throw err;
  }
}
