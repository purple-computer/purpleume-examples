// Shared by the server routes. Server-side only: Nuxt auto-imports these into
// server code, never into the page.
import { AccessToken, PurpleumeClient } from '@purpleume/server';
import { Redis } from '@upstash/redis';
import type { H3Event } from 'h3';

import { HOST_COOKIE, SESSION_SECONDS, isHostValue, signIn } from '../lib/host';
import { MemoryKv, RedisKv, type Kv } from '../lib/kv';
import { ticketByCode, type Booth, type Rest, type Ticket } from '../lib/meeting';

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
 * use: PURPLEUME_API_SECRET, HOST_PASSCODE, MEET_ROOM, and UPSTASH_REDIS_REST_*
 * or the KV_REST_API_* that the Upstash integration on Vercel sets.
 */
function settings() {
  const config = useRuntimeConfig();
  const env = process.env;
  return {
    apiSecret: config.purpleumeApiSecret || env.PURPLEUME_API_SECRET || '',
    hostPasscode: config.hostPasscode || env.HOST_PASSCODE || '',
    meetRoom: config.meetRoom || env.MEET_ROOM || 'fan-meeting',
    redisUrl: config.upstashRedisRestUrl || env.UPSTASH_REDIS_REST_URL || env.KV_REST_API_URL || '',
    redisToken: config.upstashRedisRestToken || env.UPSTASH_REDIS_REST_TOKEN || env.KV_REST_API_TOKEN || '',
  };
}

function apiSecret(): string {
  const secret = settings().apiSecret;
  if (!secret) throw new ConfigError('Set PURPLEUME_API_SECRET (see .env.example).');
  return secret;
}

function hostPasscode(): string {
  const passcode = settings().hostPasscode;
  if (passcode.length < 12) throw new ConfigError('Set HOST_PASSCODE to at least 12 characters (see .env.example).');
  return passcode;
}

// Kept on globalThis so that the development server's reloads keep one queue.
const g = globalThis as typeof globalThis & { fanMeetingKv?: Kv; fanMeetingSdk?: { secret: string; tokens: AccessToken; rest: Rest } };

function useStore(): Kv {
  if (g.fanMeetingKv) return g.fanMeetingKv;
  const { redisUrl, redisToken } = settings();
  if (redisUrl && redisToken) g.fanMeetingKv = new RedisKv(new Redis({ url: redisUrl, token: redisToken }));
  // Each request can run in a different instance on Vercel: a queue in
  // memory would lose the fans between two polls.
  else if (process.env.VERCEL) throw new ConfigError('Add an Upstash Redis database to the project (Storage in the Vercel dashboard).');
  else g.fanMeetingKv = new MemoryKv();
  return g.fanMeetingKv;
}

/**
 * The event: the store, tokens signed locally (no request to purpleUMe), the
 * REST API to see who is in the room and to end each turn, and the room name.
 */
export function useBooth(): Booth {
  const secret = apiSecret();
  if (g.fanMeetingSdk?.secret !== secret) {
    g.fanMeetingSdk = { secret, tokens: new AccessToken({ apiSecret: secret }), rest: new PurpleumeClient({ apiSecret: secret }) };
  }
  return { store: useStore(), tokens: g.fanMeetingSdk.tokens, rest: g.fanMeetingSdk.rest, room: settings().meetRoom };
}

const cookieOptions = (maxAge: number) => ({ httpOnly: true, sameSite: 'lax' as const, secure: !import.meta.dev, path: '/', maxAge });

/** True when the request carries the talent's or the staff's cookie. */
export function isHost(event: H3Event): boolean {
  return isHostValue(hostPasscode(), getCookie(event, HOST_COOKIE));
}

/** Throws 401 unless the request is the talent's or the staff's. */
export function requireHost(event: H3Event): void {
  if (!isHost(event)) throw new HttpAnswer(401, 'sign in first');
}

/** Sets the host cookie for a right passcode; false for a wrong one. */
export function signInHost(event: H3Event, given: unknown): boolean {
  const value = signIn(hostPasscode(), given);
  if (value) setCookie(event, HOST_COOKIE, value, cookieOptions(SESSION_SECONDS));
  return value !== null;
}

// The fan's page keeps their ticket code in a cookie after they redeem it.
const TICKET_COOKIE = 'fan-meeting-ticket';

export function setTicketCookie(event: H3Event, code: string): void {
  setCookie(event, TICKET_COOKIE, code, cookieOptions(24 * 3600));
}

/** The ticket of the request's cookie, or null. */
export function ticketOf(event: H3Event, store: Kv): Promise<Ticket | null> {
  return ticketByCode(store, getCookie(event, TICKET_COOKIE));
}

/** An API route that answers JSON { error } for HttpAnswer and a missing setting, and is never cached. */
export function defineFanMeetingHandler<T>(run: (event: H3Event) => Promise<T> | T) {
  return defineEventHandler(async (event) => {
    setResponseHeader(event, 'cache-control', 'no-store');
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
