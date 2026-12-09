// Shared by the API routes in server/api. Server-side only: Nuxt auto-imports
// these into server code, never into the page.
import { AccessToken, PurpleumeClient } from '@purpleume/server';
import { Redis } from '@upstash/redis';
import type { H3Event } from 'h3';

import { isLoopback } from '../lib/ip';
import { MemoryStore } from '../lib/memory-store';
import { MIN_PASSCODE_LENGTH, passcodeMatches } from '../lib/passcode';
import { RedisStore } from '../lib/redis-store';
import { CLASS_SECONDS, type Session, type Store } from '../lib/store';

/** A setting is missing: answered as a 500 that says what to do. */
export class ConfigError extends Error {}

/**
 * The private runtime config (nuxt.config.ts), never sent to the page. Each
 * value also comes from the name the other examples and the hosting platforms
 * use: PURPLEUME_API_SECRET, TEACHER_PASSCODE, and UPSTASH_REDIS_REST_* or the
 * KV_REST_API_* that the Upstash integration on Vercel sets.
 */
function settings() {
  const config = useRuntimeConfig();
  const env = process.env;
  return {
    apiSecret: config.purpleumeApiSecret || env.PURPLEUME_API_SECRET || '',
    teacherPasscode: config.teacherPasscode || env.TEACHER_PASSCODE || '',
    redisUrl: config.upstashRedisRestUrl || env.UPSTASH_REDIS_REST_URL || env.KV_REST_API_URL || '',
    redisToken: config.upstashRedisRestToken || env.UPSTASH_REDIS_REST_TOKEN || env.KV_REST_API_TOKEN || '',
  };
}

function apiSecret(): string {
  const secret = settings().apiSecret;
  if (!secret) throw new ConfigError('Set PURPLEUME_API_SECRET (see .env.example).');
  return secret;
}

/** Checks the passcode the teacher typed. It stands in for your sign-in. */
export function teacherPasscodeMatches(given: unknown): boolean {
  const expected = settings().teacherPasscode;
  if (expected.length < MIN_PASSCODE_LENGTH) throw new ConfigError(`Set TEACHER_PASSCODE to at least ${MIN_PASSCODE_LENGTH} characters (see .env.example).`);
  return passcodeMatches(given, expected);
}

let tokens: AccessToken | undefined;
let client: PurpleumeClient | undefined;

/** Signs connection tokens locally, without a request to purpleUMe. */
export function useAccessToken(): AccessToken {
  return (tokens ??= new AccessToken({ apiSecret: apiSecret() }));
}

/** The REST API: messages from the server, muting a student, closing the room. */
export function usePurpleume(): PurpleumeClient {
  return (client ??= new PurpleumeClient({ apiSecret: apiSecret() }));
}

// Kept on globalThis so that the development server's reloads keep one store.
const g = globalThis as typeof globalThis & { onlineClassStore?: Store };

export function useStore(): Store {
  if (g.onlineClassStore) return g.onlineClassStore;
  const { redisUrl, redisToken } = settings();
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
export function sessionId(event: H3Event): string | null {
  const id = getCookie(event, COOKIE);
  return id && /^[0-9a-f-]{36}$/.test(id) ? id : null;
}

/** The session behind the visitor's cookie, or null. */
export async function currentSession(event: H3Event): Promise<Session | null> {
  const id = sessionId(event);
  return id ? useStore().getSession(id) : null;
}

/** Starts a new session for the visitor: a new random cookie, whatever they had before. */
export async function startSession(event: H3Event, session: Session): Promise<void> {
  const id = crypto.randomUUID();
  await useStore().setSession(id, session);
  setCookie(event, COOKIE, id, {
    httpOnly: true,
    sameSite: 'lax',
    secure: !import.meta.dev,
    path: '/',
    maxAge: CLASS_SECONDS,
  });
}

export async function endSession(event: H3Event): Promise<void> {
  const id = sessionId(event);
  if (id) await useStore().deleteSession(id);
  deleteCookie(event, COOKIE, { path: '/' });
}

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
 * Throws 429 when the client is over the limit for this kind of request:
 * `max` per session (when there is one) and four times that per IP address.
 * Without a session the IP address is all there is, so it gets `max` alone.
 */
export async function limit(event: H3Event, who: string | null, kind: string, max: number, windowSeconds: number): Promise<void> {
  const store = useStore();
  const ip = clientIp(event);
  let ok = true;
  if (who) ok = await store.hit(`${kind}:id:${who}`, max, windowSeconds);
  if (ok && ip) ok = await store.hit(`${kind}:ip:${ip}`, who ? max * 4 : max, windowSeconds);
  // Without an IP address (your computer, or your own server without a proxy)
  // requests without a session share one counter.
  if (ok && !ip && !who) ok = await store.hit(`${kind}:anonymous`, max, windowSeconds);
  if (!ok) throw new HttpAnswer(429, 'too many requests, slow down');
}

/** An answer with a status and { error }, thrown from inside a handler. */
export class HttpAnswer extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** The JSON body as an object, or {} when it is not one. */
export async function readJson(event: H3Event): Promise<Record<string, unknown>> {
  const value: unknown = await readBody(event).catch(() => null);
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

/**
 * Defines an API route that answers JSON { error } for HttpAnswer and for a
 * missing setting, and is never cached.
 */
export function defineClassHandler<T>(run: (event: H3Event) => Promise<T>) {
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
